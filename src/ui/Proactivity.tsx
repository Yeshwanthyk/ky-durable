import { createContext, type KeyboardEvent, useCallback, useContext, useEffect, useState } from "react";
import { RIGHT_AWAY_MOST } from "../dreaming/contract";
import type { Pace, ZoneView, ProactivityLevel, ProactivityView } from "../protocol";
import { Problem } from "./Subscriptions";
import { RowValue, Stepper, Switch } from "./Controls";
import { Icon } from "../chat-kit/Icon";
import { Button } from "./kit/Button";
import { SegmentedChoice, SettingRow } from "./kit/SettingRow";
import { UsefulRate } from "./PostVerdict";
import { clockOf } from "./schedule";
import { useZone } from "./time";

type ProactivityActions = {
  readonly open: boolean;
  readonly onView: () => Promise<ProactivityView>;
  readonly onSet: (level: ProactivityLevel) => Promise<ProactivityView>;
  readonly onLooks: (looks: readonly string[]) => Promise<ProactivityView>;
  readonly onRightAway: (most: number) => Promise<ProactivityView>;
  readonly onPace: (pace: Pace) => Promise<ProactivityView>;
  readonly onZone: () => Promise<ZoneView>;
  readonly onSetZone: (zone: string | null) => Promise<ZoneView>;
  readonly onPushKey: () => Promise<string>;
  readonly onSubscribe: (device: PushDevice) => Promise<null>;
  readonly onUnsubscribe: (endpoint: string) => Promise<null>;
  readonly onWatching: (watching: boolean) => Promise<null>;
};

/** A device's push subscription as ky keeps it: its endpoint and keys, base64url. */
type PushDevice = { readonly endpoint: string; readonly p256dh: string; readonly auth: string };

/** What Settings › Proactivity does; provided around the panel. */
export const ProactivityContext = createContext<ProactivityActions>({
  open: false,
  onView: () => Promise.reject(new Error("Not connected.")),
  onSet: () => Promise.reject(new Error("Not connected.")),
  onLooks: () => Promise.reject(new Error("Not connected.")),
  onRightAway: () => Promise.reject(new Error("Not connected.")),
  onPace: () => Promise.reject(new Error("Not connected.")),
  onZone: () => Promise.reject(new Error("Not connected.")),
  onSetZone: () => Promise.reject(new Error("Not connected.")),
  onPushKey: () => Promise.reject(new Error("Not connected.")),
  onSubscribe: () => Promise.reject(new Error("Not connected.")),
  onUnsubscribe: () => Promise.reject(new Error("Not connected.")),
  onWatching: () => Promise.reject(new Error("Not connected."))
});

/** Look times a user may set, at most, as the server holds them (src/dreaming/contract.ts LOOK_TIMES). */
const MOST_LOOKS = 4;

/** Each level, and the one line under the switch that says what it does. */
const LEVELS: ReadonlyArray<{ level: ProactivityLevel; label: string; sub: string }> = [
  { level: "on", label: "On", sub: "When you're needed" },
  { level: "off", label: "Off", sub: "Only when you write" },
];

/** How often ky looks between the look times, and the line under the choice that says what it means. */
const PACES: ReadonlyArray<{ pace: Pace; label: string; sub: string }> = [
  { pace: "quiet", label: "Quiet", sub: "Only at the look times" },
  { pace: "balanced", label: "Balanced", sub: "Also every two hours and when mail arrives, when something changed" },
  { pace: "eager", label: "Eager", sub: "Also every hour and when mail arrives, when something changed" }
];

// The pace as one segmented radio group, under the schedule's looks: its label and hint across, the choice below.
function PaceRow({ pace, onChoose }: { readonly pace: Pace; readonly onChoose: (pace: Pace) => void }) {
  return (
    <div className="row stacked">
      <SettingRow label="Between looks" hint={PACES.find((each) => each.pace === pace)?.sub}>
        <SegmentedChoice small label="Pace" value={pace} options={PACES.map((each) => ({ value: each.pace, label: each.label }))} onChange={onChoose} />
      </SettingRow>
    </div>
  );
}

/** The levels as one segmented radio group: the chosen one takes Tab, and the arrows move the choice. */
function Levels({ level, onChoose }: { readonly level: ProactivityLevel; readonly onChoose: (level: ProactivityLevel) => void }) {
  return (
    <div className="card">
      <div className="row">
        <span className="row-text">
          <span className="row-label">Messages you first</span>
          <span className="row-sub">{LEVELS.find((each) => each.level === level)?.sub}</span>
        </span>
        <SegmentedChoice small label="Proactivity" value={level} options={LEVELS.map((each) => ({ value: each.level, label: each.label }))} onChange={onChoose} />
      </div>
    </div>
  );
}

/** Focus a field as it appears: it appears because the user asked for it. */
const focusOnce = (field: HTMLInputElement | null) => field?.focus();

/** A look time, kept as "18:00", as the page writes every time: "6:00 PM". */
function lookClock(time: string): string {
  const [hour = 0, minute = 0] = time.split(":").map(Number);

  return clockOf(hour, minute);
}

/** The look times as chips, each removable, and a time to add while there is room. */
function Looks({ looks, onChange }: { readonly looks: readonly string[]; readonly onChange: (looks: readonly string[]) => void }) {
  const [adding, setAdding] = useState<string | null>(null);

  const add = () => {
    if (!adding) return;
    onChange([...looks, adding]);
    setAdding(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") add();

    if (event.key === "Escape") setAdding(null);
  };

  return (
    <div className="row stacked">
      <SettingRow label="Looks at">
        <ul className="chips" aria-label="When ky looks">
          {looks.map((time) => (
            <li key={time} className="chip tabular">
              <span>{lookClock(time)}</span>
              <button type="button" className="chip-remove pressable" aria-label={`Remove ${lookClock(time)}`} onClick={() => onChange(looks.filter((each) => each !== time))}>
                <Icon name="x" size={11} />
              </button>
            </li>
          ))}
          {looks.length >= MOST_LOOKS ? null : adding === null ? (
            <li>
              <button type="button" className="chip chip-add pressable" aria-label="Add a time" onClick={() => setAdding("")}>
                <Icon name="plus" size={12} />
              </button>
            </li>
          ) : (
            <li className="chip chip-field">
              <input ref={focusOnce} type="time" aria-label="Look time" value={adding} onKeyDown={onKeyDown} onChange={(event) => setAdding(event.target.value)} />
              <Button variant="primary" size={28} disabled={adding === ""} onClick={add}>
                Add
              </Button>
            </li>
          )}
        </ul>
      </SettingRow>
    </div>
  );
}

/** The select's value for following where the browser connects. */
const AUTOMATIC = "";

/** Every zone this browser knows, for the select; none where it can't list them. */
const ZONES: readonly string[] = Intl.supportedValuesOf?.("timeZone") ?? [];

/** The time now in `zone`, as the user reads a clock; null where this browser doesn't know the zone. */
function timeIn(zone: string): string | null {
  try {
    return new Intl.DateTimeFormat(undefined, { timeZone: zone, weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date());
  } catch {
    return null;
  }
}

/** The time in `zone` now, kept current. */
function LocalTime({ zone }: { readonly zone: string }) {
  const [, tick] = useState(0);

  useEffect(() => {
    const clock = setInterval(() => tick((n) => n + 1), 30_000);

    return () => clearInterval(clock);
  }, []);

  return <>{timeIn(zone) ?? zone}</>;
}

/** A zone as people name it: its city, "America/Toronto" as Toronto. */
const cityOf = (zone: string) => (zone.split("/").at(-1) ?? zone).replaceAll("_", " ");

/** What the time zone row says: the pinned zone's city, or Auto and the city it follows. */
function zoneWords(pinned: string | null, detected: string | null): string {
  if (pinned !== null) return cityOf(pinned);

  return detected === null ? "Auto" : `Auto · ${cityOf(detected)}`;
}

/** The user's time zone, followed from where they connect or pinned, and the time there now: a row that opens the list. */
function TimeZone({ onFail }: { readonly onFail: (error: Error) => void }) {
  const actions = useContext(ProactivityContext);
  const [view, setView] = useState<ZoneView | null>(null);

  useEffect(() => {
    if (!actions.open) return;

    actions.onZone().then(setView, onFail);

    // Asked again on coming back, as another device may have pinned it meanwhile; a failed ask keeps what shows.
    const ask = () => {
      if (document.visibilityState === "visible") actions.onZone().then(setView, () => undefined);
    };

    window.addEventListener("focus", ask);
    document.addEventListener("visibilitychange", ask);

    return () => {
      window.removeEventListener("focus", ask);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [actions, onFail]);

  if (view === null) return null;
  const pinned = view.pinned ? view.zone : null;
  const detected = view.detected ?? (view.pinned ? null : view.zone);

  return (
    <label className="row picker">
      <span className="row-text">
        <span className="row-label">Time zone</span>
        {view.zone === null ? null : (
          <span className="row-sub">
            <LocalTime zone={view.zone} />
          </span>
        )}
      </span>
      <RowValue>{zoneWords(pinned, detected)}</RowValue>
      <Icon name="chevronUpDown" size={14} className="row-chevron" />
      <select aria-label="Time zone" className="picker-select" value={pinned ?? AUTOMATIC} onChange={(event) => actions.onSetZone(event.target.value || null).then(setView, onFail)}>
        <option value={AUTOMATIC}>{`Automatic (${detected ?? "not known yet"})`}</option>
        {pinned !== null && !ZONES.includes(pinned) ? <option value={pinned}>{pinned}</option> : null}
        {ZONES.map((zone) => (
          <option key={zone} value={zone}>
            {zone}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Whether this browser can show ky's pushes at all. */
const pushable = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** An iPhone or iPad with ky open in Safari rather than from the Home Screen, where it gets no pushes. */
const iosInBrowser = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !matchMedia("(display-mode: standalone)").matches;

/** This device's push subscription, if it has one. */
async function subscription(): Promise<PushSubscription | null> {
  return (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null;
}

/** ky's service worker on this page, which a subscription is made through. */
async function worker(): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.getRegistration();

  if (!registration) throw new Error("ky's service worker isn't running on this page; reload it and try again.");

  return registration;
}

/** ky's VAPID public key's bytes, from its base64url. */
const keyBytes = (key: string) => Uint8Array.from(atob(key.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));

/** Subscribe this device with ky's VAPID `key`, once notifications are allowed. */
async function subscribeWith(key: string): Promise<PushDevice> {
  return deviceOf(await (await worker()).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
}

/** Ask to show notifications, and subscribe this device with ky's VAPID `key`. */
async function subscribe(key: string): Promise<PushDevice> {
  // First, while the click still counts as the user's: Safari asks only then.
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked for ky in this browser's settings.");
  const device = await subscribeWith(key);
  wanted(true);

  return device;
}

/** Kept while the user wants this device's notifications on, so a subscription the browser dropped is made again. */
const WANTED = "ky-push-wanted";

/** Whether the user turned this device's notifications on, or with `on`, say so. Storage may be gone or refuse. */
function wanted(on?: boolean): boolean {
  try {
    if (on === true) localStorage.setItem(WANTED, "1");
    else if (on === false) localStorage.removeItem(WANTED);

    return localStorage.getItem(WANTED) !== null;
  } catch {
    return false;
  }
}

/** Whether `made` was subscribed with ky's VAPID `key`. */
function madeWith(made: PushSubscription, key: string): boolean {
  const was = made.options.applicationServerKey;

  return was !== null && new Uint8Array(was).join() === keyBytes(key).join();
}

/**
 * Whether this device gets ky's pushes, making sure ky knows it: a subscription made with another VAPID key (a new
 * Vault) is made again with `key`, one the browser dropped (iOS does, and ky forgets an endpoint its push service
 * says is gone) is made again while the user still wants it, and either way ky is told of it, as it may have lost
 * its row (a restore) or the endpoint may be new.
 */
async function resume(key: string, remember: (device: PushDevice) => Promise<null>): Promise<boolean> {
  if (Notification.permission !== "granted") return false;
  const made = await subscription();

  if (made === null && !wanted()) return false;
  // One made before ky kept the wish is wanted all the same.
  wanted(true);
  const device = made !== null && madeWith(made, key) ? deviceOf(made) : await (made?.unsubscribe() ?? Promise.resolve()).then(() => subscribeWith(key));
  await remember(device);

  return true;
}

/** Whether the user is looking at this page: shown, and in focus or in a frame of it, such as a site's preview. */
const looking = () => document.visibilityState === "visible" && (document.hasFocus() || document.activeElement instanceof HTMLIFrameElement);

/** Reads ky's zone each time the socket opens, for every time on the page. */
export function useZoneUpkeep({ open, onZone }: ProactivityActions): void {
  useZone();

  // biome-ignore-start lint/correctness/useExhaustiveDependencies: read again only when the socket opens
  useEffect(() => {
    if (open) onZone().catch(() => undefined);
  }, [open]);
  // biome-ignore-end lint/correctness/useExhaustiveDependencies: read again only when the socket opens
}

/**
 * Keeps ky told, on each socket `actions` opens, whether the user is looking at this page, so a reply to them pushes
 * only when they aren't (src/push/replies.ts); hidden, the page says so before iOS freezes it. And at launch, keeps
 * this device's subscription known to ky, made again if the browser dropped it, without opening Settings first.
 */
export function usePushUpkeep(actions: ProactivityActions, session: string): void {
  // Each chat has its own socket, and each socket its own word.
  useEffect(() => {
    if (!actions.open) return;
    let said: boolean | null = null;

    const say = () => {
      const now = looking();

      if (now === said) return;
      said = now;
      actions.onWatching(now).catch(() => {
        said = null;
      });
    };

    // Focus moves to a frame after its blur, so read it once that has settled.
    const later = () => setTimeout(say, 0);
    say();
    document.addEventListener("visibilitychange", say);
    window.addEventListener("focus", later);
    window.addEventListener("blur", later);
    window.addEventListener("pagehide", say);

    return () => {
      document.removeEventListener("visibilitychange", say);
      window.removeEventListener("focus", later);
      window.removeEventListener("blur", later);
      window.removeEventListener("pagehide", say);
    };
  }, [actions, session]);

  useEffect(() => {
    if (!actions.open || !pushable()) return;
    actions
      .onPushKey()
      .then((key) => resume(key, actions.onSubscribe))
      .catch(() => undefined);
  }, [actions]);
}

/** A subscription as ky keeps it; ky refuses one without its keys. */
function deviceOf(made: PushSubscription): PushDevice {
  const keys = made.toJSON().keys ?? {};

  return { endpoint: made.endpoint, p256dh: keys.p256dh ?? "", auth: keys.auth ?? "" };
}

/** Unsubscribe this device, if it is subscribed, and tell ky through `forget`. */
async function unsubscribe(forget: (endpoint: string) => Promise<null>): Promise<void> {
  const made = await subscription();

  wanted(false);

  if (!made) return;
  await made.unsubscribe();
  await forget(made.endpoint);
}

/** What to say under the switch, if anything: on an iPhone in Safari, how to get notifications at all. */
function deviceNote(can: boolean, problem: string | null): string | null {
  if (iosInBrowser()) return "Add ky to your Home Screen first";

  return can ? problem : "Not supported in this browser";
}

/** Notifications on this device, on or off, and how many posts a day may notify. */
function Notifications({ view, onRightAway }: { readonly view: ProactivityView; readonly onRightAway: (most: number) => void }) {
  const actions = useContext(ProactivityContext);
  const [key, setKey] = useState<string | null>(null);
  const [on, setOn] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const can = pushable();

  useEffect(() => {
    if (!can || !actions.open) return;
    // The key is fetched ahead, so a click goes straight to asking.
    actions
      .onPushKey()
      .then(async (current) => {
        setKey(current);
        setOn(await resume(current, actions.onSubscribe));
      })
      .catch((error: Error) => setProblem(error.message));
  }, [actions, can]);

  const toggle = () => {
    if (key === null) return;
    setProblem(null);
    (on ? unsubscribe(actions.onUnsubscribe) : subscribe(key).then(actions.onSubscribe)).then(
      () => setOn(!on),
      (error: Error) => setProblem(error.message)
    );
  };

  const note = deviceNote(can, problem);

  return (
    <section className="group">
      <h3 className="group-label">Notifications</h3>
      <div className="card">
        <div className="row">
          <span className="row-text">
            <span className="row-label">This device</span>
            {note === null ? null : (
              <span className="row-sub" data-problem={problem !== null && note === problem}>
                {note}
              </span>
            )}
          </span>
          <Switch on={on} label="Notifications on this device" disabled={!can || key === null} onFlip={toggle} />
        </div>
        <div className="row">
          <label className="row-text" htmlFor="right-away">
            <span className="row-label">Per day, at most</span>
            <span className="row-sub">Replies always notify</span>
          </label>
          <Stepper id="right-away" value={view.rightAway} min={0} max={RIGHT_AWAY_MOST} onChange={onRightAway} />
        </div>
      </div>
    </section>
  );
}

/** Whether Proactivity is on, for its row on Settings' first page; nothing until ky says. */
export function ProactivityValue() {
  const actions = useContext(ProactivityContext);
  const [level, setLevel] = useState<ProactivityLevel | null>(null);

  useEffect(() => {
    if (actions.open) actions.onView().then((view) => setLevel(view.level), () => undefined);
  }, [actions]);

  return level === null ? null : <RowValue>{LEVELS.find((each) => each.level === level)?.label}</RowValue>;
}

// How proactive ky is: on or off, when it looks, and what notifies this device.
export function Proactivity() {
  const actions = useContext(ProactivityContext);
  const [view, setView] = useState<ProactivityView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const fail = useCallback((error: Error) => setProblem(error.message), []);

  useEffect(() => {
    // Asked once the socket is open, and again on each reconnect.
    if (actions.open) actions.onView().then(setView, fail);
  }, [actions, fail]);

  if (view === null) return <p className="group-empty">{problem ?? "Loading…"}</p>;

  const choose = (level: ProactivityLevel) => {
    setView({ ...view, level });
    actions.onSet(level).then(setView, fail);
  };

  const setLooks = (looks: readonly string[]) => {
    setProblem(null);
    actions.onLooks(looks).then(setView, fail);
  };

  const setRightAway = (most: number) => {
    setProblem(null);
    setView({ ...view, rightAway: most });
    actions.onRightAway(most).then(setView, fail);
  };

  const setPace = (pace: Pace) => {
    setProblem(null);
    setView({ ...view, pace });
    actions.onPace(pace).then(setView, fail);
  };

  return (
    <div id="settings-proactivity">
      <section className="group" aria-label="Unasked">
        <Levels level={view.level} onChoose={choose} />
        <UsefulRate />
      </section>
      <section className="group">
        <h3 className="group-label">Schedule</h3>
        <div className="card">
          {view.level === "off" ? null : <Looks looks={view.looks} onChange={setLooks} />}
          {view.level === "off" ? null : <PaceRow pace={view.pace} onChoose={setPace} />}
          <TimeZone onFail={fail} />
        </div>
      </section>
      <Notifications view={view} onRightAway={setRightAway} />
      <Problem text={problem ?? undefined} />
    </div>
  );
}
