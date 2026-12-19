/*
 * Kofra telemetry SDK for JavaScript: browsers, Node.js 18+ and Electron. No dependencies.
 *
 *   import { init, track, captureException } from "./kofra-telemetry.js";
 *   init({ server: "https://apps.example.com", key: "kti_…", version: "1.4.0" });
 *
 * Sends a session when initialised, your events, and every uncaught error as a crash.
 * Events are batched and sent every few seconds; nothing is sent if init() isn't called.
 */
const state = { cfg: null, queue: [], timer: null, sessionId: null, deviceId: null };
const isNode = typeof process !== "undefined" && !!process.versions?.node && typeof window === "undefined";

let uuidCount = 0;
function uuid() {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  // Older runtimes: a version 4 UUID from the platform's secure random numbers.
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = (Date.now() / 2 ** (i % 6) + ++uuidCount * 131 + i * 17) & 255; // no secure source at all: unique, not secret
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A random ID per installation, kept so returning users count once. Never personal data. */
function deviceId(cfg) {
  if (cfg.deviceId) return cfg.deviceId;
  try {
    if (!isNode && globalThis.localStorage) {
      let id = localStorage.getItem("kofra.deviceId");
      if (!id) localStorage.setItem("kofra.deviceId", (id = uuid()));
      return id;
    }
  } catch { /* storage unavailable */ }
  return uuid();
}

function platform() {
  if (isNode) {
    const os = { win32: "windows", darwin: "macos", linux: "linux" }[process.platform] ?? process.platform;
    return { os, arch: process.arch };
  }
  const ua = (globalThis.navigator?.userAgentData?.platform || globalThis.navigator?.userAgent || "").toLowerCase();
  const os = /android/.test(ua) ? "android" : /iphone|ipad/.test(ua) ? "ios" : /win/.test(ua) ? "windows" : /mac/.test(ua) ? "macos" : /linux|x11/.test(ua) ? "linux" : "web";
  return { os, arch: undefined };
}

function push(ev) {
  if (!state.cfg) return;
  const { os, arch } = platform();
  state.queue.push({ version: state.cfg.version, os, arch, deviceId: state.deviceId, sessionId: state.sessionId, timestamp: new Date().toISOString(), ...ev });
  if (state.queue.length >= 50 || ev.type === "crash") flush();
  else if (!state.timer) state.timer = setTimeout(flush, state.cfg.flushInterval ?? 5000);
}

export async function flush() {
  clearTimeout(state.timer);
  state.timer = null;
  if (!state.cfg || !state.queue.length) return;
  const events = state.queue.splice(0, 100);
  const url = `${state.cfg.server.replace(/\/+$/, "")}/ingest/v1/events`;
  const body = JSON.stringify({ events });
  try {
    // While a page is closing, sendBeacon is the only request that reliably leaves.
    if (!isNode && document?.visibilityState === "hidden" && navigator.sendBeacon) {
      navigator.sendBeacon(`${url}?key=${encodeURIComponent(state.cfg.key)}`, new Blob([body], { type: "text/plain" }));
    } else {
      await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-kofra-key": state.cfg.key }, body, keepalive: !isNode });
    }
  } catch {
    if (state.queue.length < 500) state.queue.unshift(...events); // retried with the next batch
  }
  if (state.queue.length) state.timer = setTimeout(flush, state.cfg.flushInterval ?? 5000);
}

function errorEvent(type, err, extra) {
  const e = err instanceof Error ? err : new Error(String(err));
  return { type, name: e.name, message: e.message, stack: e.stack, props: extra };
}

/** Starts reporting. Options: server, key, version, deviceId?, autoCapture (default true), flushInterval. */
export function init(cfg) {
  if (!cfg?.server || !cfg?.key) throw new Error("kofra-telemetry: init({ server, key }) is required");
  state.cfg = cfg;
  state.deviceId = deviceId(cfg);
  state.sessionId = uuid();
  push({ type: "session" });
  if (cfg.autoCapture === false) return;
  if (isNode) {
    process.on("uncaughtException", async (err) => {
      push(errorEvent("crash", err));
      await flush();
      process.exit(1);
    });
    process.on("unhandledRejection", (reason) => push(errorEvent("error", reason, { unhandledRejection: true })));
    process.on("beforeExit", () => flush());
  } else {
    addEventListener("error", (e) => push(errorEvent("crash", e.error ?? e.message)));
    addEventListener("unhandledrejection", (e) => push(errorEvent("error", e.reason, { unhandledRejection: true })));
    addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
  }
}

/** Counts something people do, with optional properties: track("report.exported", { rows: 12 }). */
export function track(name, props) {
  push({ type: "event", name: String(name).slice(0, 200), props });
}

/** Reports a handled error. Use { fatal: true } for a crash you caught before exiting. */
export function captureException(err, props, { fatal = false } = {}) {
  push(errorEvent(fatal ? "crash" : "error", err, props));
}
