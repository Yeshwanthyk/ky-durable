# Network lane: unkernel in a Worker

## 1. Answer

A guest TCP connection is terminated by unkernel's JS `NetStack`, then leaves through one Worker-side backend: raw `node:net` (Workers `connect()`) sockets for public IPv4 ports 80/443, capped at 16 concurrent connections, private/reserved ranges refused, no UDP except DHCP/DNS, no IPv6, no inbound; for Cloudflare IP ranges the backend instead terminates TLS 1.3 in the Worker with a locally trusted CA and forwards via `fetch()`, because Workers `connect()` refuses Cloudflare IPs. Yes, a custom backend can send `github.internal` to the same `GithubProxy` Worker entrypoint by calling `ctx.exports.GithubProxy({ props: { machine: id } }).fetch(request)` from the DO, keeping the GitHub token outside the guest, provided it serves POST/binary bodies (git smart HTTP; `fetchRoutes` handles only GET/HEAD). Yes, the guest can be restricted to an allow-list (by name, or only `github.internal`), and `apk add`/`pip install` still work if their mirror/CDN names are allowed and the backend carries HTTP/1.1 + TLS with half-close.

## 2. Findings

**Path out.** `GuestNetwork extends NetStack` (`network.ts:172`) over `demoBackend`→`directBackend()` (`network.ts:138-139,177`). `TcpConn.connect()` calls `backend.connect({host,port})` with the numeric `backendHost` address (unkernel `js/core/net.ts:462-465`); reserved addresses return null so NetStack refuses (`network.ts:184-187`, `net.ts:463-464`). Otherwise `demoBackend` checks port/cap, then `connectCloudflare` or `backend.connect`→`net.connect` (`network.ts:148-163`, `js/node/net.ts:20-21`).

**Allowed/blocked.** - Ports/concurrency: only 80/443; `active.size >= 16 || (address.port !== 80 && address.port !== 443)` refused (`network.ts:148-151`; README:53 "Public IPv4 TCP ports 80 and 443, capped concurrent guest sockets").
- Private/reserved IPv4: BlockList covers 10/8, 100.64/10, 169.254/16, 172.16/12, 192.0.0/24, 192.0.2/24, 192.88.99/24, 192.168/16, 198.18/15, 198.51.100/24, 203.0.113/24, 240/4 (`network.ts:44-52`), enforced at connect even for DNS-returned addresses (`network.ts:184-187`). NetStack also blocks 10.0.2/24, 0/8, 127/8, multicast/broadcast; gateway→127.0.0.1 needs `hostLoopback`, default false (`net.ts:704-710,638`).
- UDP/ICMP: DHCP/DNS handled in NetStack (`net.ts:998-1012,1117-1165`). `demoBackend` has no `udp`, so other UDP (incl. QUIC) gets ICMP port unreachable (`net.ts:1009-1012`); ICMP echo beyond gateway needs `backend.ping`, absent (`net.ts:960-970`). No IPv6 (`net.ts:47-50`); AAAA gets NOERROR no answers (`net.ts:1161`). No inbound (`4.network.md:42`; `README.md:322-325`).

**DNS.** Resolver at 10.0.2.3 (`net.ts:645`) calls `backend.lookup(name)` (`net.ts:1152`) → `dns.lookup(...,{family:4,all:true})` (`node/net.ts:87-95`); `network.ts:176` says workerd uses DoH (unverified). Lookups are ungated (`4.network.md:99`); the numeric connect is gated.

**Cloudflare MITM.** `connect()` cannot open sockets to Cloudflare IP ranges (`cf-ranges.ts:3-4`; 15 ranges at `cf-ranges.ts:6-24`). For those only, `connectCloudflare` probes raw for 400 ms then uses `cfHttpConnection` (`network.ts:60-66,84-89,112-113`). That runs TLS 1.3 (`tls13-server.ts:6-9,208`), mints a leaf for the SNI issued by `MITM_CA_KEY` (`leaf-cert.ts:163-214`, chain `[leaf,ca]` line 213, sent `tls13-server.ts:292-293`), parses HTTP/1.1, calls `fetch()` (`http-bridge.ts:160-180`). Guest trusts it via `/etc/ssl/certs/ca-certificates.crt` and `CODEX_CA_CERTIFICATE` (`tenant.ts:288-294,419`). Meaning: the Worker reads/alters plaintext to every CF-fronted host (logs host+path only: `http-bridge.ts:16-21,170,186`); the CA key is a universal guest MITM key. Bridge limits: TLS1.3/X25519/AES-128-GCM/P256 (`tls13-server.ts:6-9,248-250`), HTTP/1.1, no WebSocket (`http-bridge.ts:317-320`), 16 MiB body (14), 20 s timeout (179). Crypto/fetch must run in a live Worker request via `HostPump` (`network.ts:8-40`, `tls13-server.ts:238-244`).

**github.internal.** ky routes the container's `github.internal` to `ctx.exports.GithubProxy({props:{machine:id}})` (`cloud.ts:121-123`); `GithubProxy.fetch` keys only on `ctx.props.machine`, adds the Vault token and limits repos/`ky/*` pushes (`github.ts:184-196,105-142`). A DO can call `ctx.exports.GithubProxy({props:{machine:id}}).fetch(request)` (`server.ts:74`; `tests/sandboxes.test.ts:418-422`). Guest git rewrites `https://github.com/`→`http://github.internal/api/git/` (`cli/runner/cloud.ts:46,72`). `fetchRoutes` rejects POST/bodies (`net-fetch.ts:82-84`), so use a custom backend mapping `github.internal` to a 198.51.100.0/24 placeholder (`net-fetch.ts:34,87-88,344-345`). Sketch (production needs HostPump, streaming, chunked bodies):

```ts
import { refusedConnection, type NetBackend } from "unkernel/web";
const IP = "198.51.100.10", enc = new TextEncoder(), lat = new TextDecoder("latin1");
export function githubBackend(proxy: { fetch(r: Request): Promise<Response> }): NetBackend {
  return {
    lookup: (n) => n.toLowerCase().replace(/\.$/, "") === "github.internal"
      ? Promise.resolve([IP]) : Promise.reject(Object.assign(new Error("nx"), { code: "ENOTFOUND" })),
    connect(addr, ev) {
      if (addr.host !== IP || addr.port !== 80) return refusedConnection(ev, "no route");
      let buf = "", dead = false;
      const emit = (b: string | Uint8Array) => !dead && ev.onData(typeof b === "string" ? enc.encode(b) : b);
      queueMicrotask(() => !dead && ev.onConnect());
      async function pump() {
        const i = buf.indexOf("\r\n\r\n"); if (i < 0) return;
        const head = buf.slice(0, i), rest = buf.slice(i + 4);
        const n = Number(/\r\ncontent-length:\s*(\d+)/i.exec(head)?.[1] ?? 0);
        if (rest.length < n) return;
        const [method, target] = head.split("\r\n")[0]!.split(" ");
        const headers = new Headers();
        for (const l of head.split("\r\n").slice(1)) {
          const k = l.indexOf(":"); headers.append(l.slice(0, k), l.slice(k + 1).trim());
        }
        const body = Uint8Array.from(rest.slice(0, n), (c) => c.charCodeAt(0));
        const res = await proxy.fetch(new Request(`http://github.internal${target}`, { method, headers,
          body: method === "GET" || method === "HEAD" ? undefined : body }));
        const out = new Uint8Array(await res.arrayBuffer());
        emit(`HTTP/1.1 ${res.status} ${res.statusText}\r\nContent-Length: ${out.length}\r\nConnection: close\r\n\r\n`);
        emit(out); dead = true; ev.onEnd(); ev.onClose(null);
      }
      return { write(d) { if (!dead) { buf += lat.decode(d); void pump().catch((e) => { dead = true; ev.onClose(e); }); } },
        end() {}, destroy() { dead = true; }, pause() {}, resume() {}, buffered: 0 };
    },
  };
}
```

**Allow-list.** `policyBackend(inner, ({name}) => allowed.has(name), {connectByName:true})` sniffs SNI/Host on 443/80; since SNI/Host is guest-controlled, `connectByName` (or a custom backend) is required (`4.network.md:59-93`; `net-policy.ts:220-263`). `apk add`/`pip install` are HTTPS GETs and work when mirror/CDN names are allowed (e.g. `dl-cdn.alpinelinux.org`, `pypi.org`, `files.pythonhosted.org`), with half-close (`4.network.md:29,39`) and the MITM bridge for CF-fronted names.

## 3. What would block ky, worst first

1. **Cloudflare MITM CA**: CF-fronted hosts fail without CA+bridge; with it the DO holds a universal guest-trust CA. Which needed hosts are CF-fronted is unverified (GitHub included).
2. **github.internal backend**: needs a real HTTP/1.1 server (POST, chunked, streaming, cancellation), a live-request HostPump, and `ctx.exports` in the kernel DO.
3. **Egress envelope**: only 80/443, 16 sockets, no UDP (no QUIC), no IPv6, no inbound.
4. **Allow-listing**: name rules need `connectByName`; raw `directBackend()` reaches LAN/metadata unless refused.

## 4. Open questions

- Does ky's kernel DO have `ctx.exports.GithubProxy` with right props in the same script? (unverified)
- Does workerd have `node:dgram`? (unverified; omitted here)
- Exact Alpine/PyPI CDN allow-list; whether guest git sends chunked bodies.
