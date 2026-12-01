import type { PushDevice } from "../push/contract";
import { base64url } from "../push/webpush";

const encoder = new TextEncoder();

const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: BufferSource, info: Uint8Array<ArrayBuffer>, bytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);

  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/** A device as a browser makes one: its key pair and secret, and the subscription it hands ky. */
export async function aDevice(endpoint: string): Promise<{ device: PushDevice; keys: CryptoKeyPair; auth: Uint8Array<ArrayBuffer> }> {
  const keys = await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));

  return { device: { endpoint, p256dh: base64url(raw), auth: base64url(auth) }, keys, auth };
}

/** A push's body opened as the device does, by RFC 8291 from the receiving side: its plaintext. */
export async function openPush(body: Uint8Array<ArrayBuffer>, keys: CryptoKeyPair, auth: Uint8Array<ArrayBuffer>): Promise<string> {
  const salt = body.slice(0, 16);
  const idLength = body[20] ?? 0;
  const asPublic = body.slice(21, 21 + idLength);
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));
  const sender = await crypto.subtle.importKey("raw", asPublic, ECDH, false, []);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: sender }, keys.privateKey, 256);
  const info = new Uint8Array([...encoder.encode("WebPush: info\0"), ...uaPublic, ...asPublic]);
  const ikm = await hkdf(auth, shared, info, 32);
  const cek = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, encoder.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["decrypt"]);
  const nonce = await hkdf(salt, ikm, encoder.encode("Content-Encoding: nonce\0"), 12);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, cek, body.slice(21 + idLength)));

  if (plain.at(-1) !== 2) throw new Error("Expected the last Web Push record.");

  return new TextDecoder().decode(plain.slice(0, -1));
}
