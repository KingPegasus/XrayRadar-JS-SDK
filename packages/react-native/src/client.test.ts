import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Platform } from "react-native";
import type { EventPayload, Transport } from "@xrayradar/core";
import {
  ReactNativeClient,
  addBreadcrumb,
  captureException,
  captureMessage,
  flush,
  getClient,
  init,
  resetGlobal,
  setContext,
  setExtra,
  setTag,
  setUser,
  trackNavigationContainer,
} from "./client.js";
import { QUEUE_STORAGE_KEY } from "./queue.js";
import { SDK_NAME, SDK_VERSION } from "./version.js";
import { makeEvent, memoryStorage, tick } from "./testUtils.js";
import type { GlobalHandler } from "./handlers.js";

type G = { ErrorUtils?: unknown; HermesInternal?: unknown; __DEV__?: boolean; fetch: typeof fetch };
const g = globalThis as unknown as G;
const realFetch = g.fetch;

function memoryTransport() {
  const sent: EventPayload[] = [];
  const transport: Transport & { sent: EventPayload[] } = { sent, sendEvent: (e) => void sent.push(e), flush: vi.fn() };
  return transport;
}

function fakeErrorUtils() {
  const previous = vi.fn();
  let handler: GlobalHandler | undefined = previous;
  g.ErrorUtils = { getGlobalHandler: () => handler, setGlobalHandler: (h: GlobalHandler) => (handler = h) };
  return { previous, fire: (e: unknown, fatal?: boolean) => handler?.(e, fatal), current: () => handler };
}

beforeEach(() => {
  g.fetch = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
});

afterEach(() => {
  resetGlobal();
  delete g.ErrorUtils;
  delete g.HermesInternal;
  g.__DEV__ = false;
  g.fetch = realFetch;
  Platform.OS = "android";
});

describe("ReactNativeClient", () => {
  it("is disabled without dsn, transport or debug", () => {
    const client = new ReactNativeClient();
    expect(client.enabled).toBe(false);
    expect(client.captureException(new Error("x"))).toBeNull();
    expect(client.captureMessage("x")).toBeNull();
    client.addBreadcrumb("x");
    expect(client.scope.getBreadcrumbs()).toHaveLength(0);
  });

  it("builds React Native events with device, os and runtime context", async () => {
    const transport = memoryTransport();
    const client = new ReactNativeClient({
      transport,
      release: "app@1.2.3",
      dist: "45",
      app: { name: "Demo", version: "1.2.3" },
      integrations: false,
    });
    const err = new Error("boom");
    err.stack = "Error: boom\n    at outer (address at index.android.bundle:1:10)\n    at inner (address at index.android.bundle:1:20)";
    const id = client.captureException(err);
    await tick();
    const [event] = transport.sent;
    expect(event?.event_id).toBe(id);
    expect(event).toMatchObject({
      platform: "react-native",
      sdk: { name: SDK_NAME, version: SDK_VERSION },
      level: "error",
      fingerprint: ["Error", "boom", "outer"],
    });
    expect(event?.exception?.values[0]?.stacktrace?.frames.map((f) => f.function)).toEqual(["inner", "outer"]);
    expect(event?.contexts).toMatchObject({
      environment: "production",
      release: "app@1.2.3",
      tags: { dist: "45" },
      device: { model: "Pixel 9", manufacturer: "Google", brand: "google", family: "Android", screen_width: 1082 },
      os: { name: "Android", version: "15", api_level: 34 },
      runtime: { name: "react-native", version: "0.82.1", engine: "jsc" },
      app: { name: "Demo", version: "1.2.3" },
    });
  });

  it("fingerprints on the innermost app frame, skipping native frames", async () => {
    const transport = memoryTransport();
    const client = new ReactNativeClient({ transport, integrations: false });
    const err = new SyntaxError("JSON Parse error");
    err.stack = ["SyntaxError: JSON Parse error", "    at parse (native)", "    at onPress (address at index.android.bundle:1:5)"].join("\n");
    client.captureException(err);
    const noFrames = new Error("no stack");
    noFrames.stack = undefined;
    client.captureException(noFrames);
    await tick();
    expect(transport.sent[0]?.fingerprint).toEqual(["SyntaxError", "JSON Parse error", "onPress"]);
    expect(transport.sent[1]?.fingerprint).toEqual(["Error", "no stack"]);
  });

  it("describes iOS devices and Hermes", async () => {
    Platform.OS = "ios";
    const savedConstants = Platform.constants;
    Platform.constants = { systemName: "iOS", osVersion: "18.1", interfaceIdiom: "phone", reactNativeVersion: { major: 0, minor: 80, patch: 0, prerelease: "rc.1" } };
    g.HermesInternal = {};
    try {
      const transport = memoryTransport();
      new ReactNativeClient({ transport, integrations: false, device: { model: "iPhone 17", name: "Test phone" } }).captureMessage("hi", { level: "info" });
      await tick();
      expect(transport.sent[0]?.contexts).toMatchObject({
        device: { family: "iPhone", model: "iPhone 17", name: "Test phone", screen_width: 1082 },
        os: { name: "iOS", version: "18.1" },
        runtime: { version: "0.80.0-rc.1", engine: "hermes" },
      });
      expect(transport.sent[0]?.level).toBe("info");
    } finally {
      Platform.constants = savedConstants;
    }
  });

  it("defaults environment to development in dev builds", () => {
    g.__DEV__ = true;
    const client = new ReactNativeClient({ transport: memoryTransport(), integrations: false });
    expect(client.options.environment).toBe("development");
  });

  it("applies scope, per-capture context, beforeSend and sampleRate", async () => {
    const transport = memoryTransport();
    const client = new ReactNativeClient({
      transport,
      integrations: false,
      beforeSend: async (e) => (e.message.includes("drop") ? null : { ...e, message: e.message + "!" }),
    });
    client.setUser({ id: "u1" });
    client.setTag("k", "v");
    client.setExtra("e", 1);
    client.setContext("cart", { items: 2 });
    client.addBreadcrumb("clicked", { category: "ui" });
    client.captureMessage("hello", { context: { tags: { one: "off" } }, breadcrumbs: [{ timestamp: "t", message: "extra" }] });
    client.captureMessage("drop me");
    await tick();
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]).toMatchObject({ message: "hello!", level: "error" });
    expect(transport.sent[0]?.contexts).toMatchObject({ user: { id: "u1" }, tags: { k: "v", one: "off" }, extra: { e: 1, cart: { items: 2 } } });
    expect(transport.sent[0]?.breadcrumbs.map((b) => b.message)).toEqual(["clicked", "extra"]);
    expect(client.scope.getContext().tags).not.toHaveProperty("one");
    client.clearBreadcrumbs();
    expect(client.scope.getBreadcrumbs()).toHaveLength(0);

    const never = new ReactNativeClient({ transport, sampleRate: 0, integrations: false });
    expect(never.captureException(new Error("x"))).toBeNull();
  });

  it("sends the event even if beforeSend throws, and never throws from a failing transport", async () => {
    const transport = memoryTransport();
    const client = new ReactNativeClient({
      transport,
      integrations: false,
      debug: true,
      beforeSend: () => {
        throw new Error("bad hook");
      },
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    client.captureMessage("kept");
    await tick();
    expect(transport.sent).toHaveLength(1);
    warn.mockRestore();

    const broken = new ReactNativeClient({
      transport: { sendEvent: () => Promise.reject(new Error("down")), flush: () => Promise.reject(new Error("down")) },
      integrations: false,
    });
    expect(() => broken.captureMessage("x")).not.toThrow();
    await expect(broken.flush()).resolves.toBeUndefined();
  });

  it("reports uncaught errors through ErrorUtils and saves fatal ones before the app crashes", async () => {
    const eu = fakeErrorUtils();
    const storage = memoryStorage();
    const statuses = [500];
    g.fetch = vi.fn(async () => {
      const status = statuses.shift() ?? 200;
      return { ok: status === 200, status } as Response;
    });
    new ReactNativeClient({ dsn: "https://xrayradar.com/1", authToken: "t", storage, integrations: false });
    await tick();
    eu.fire(new Error("crash"), true);
    expect(eu.previous).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(eu.previous).toHaveBeenCalledTimes(1));

    // The send failed (500), so the crash stays in storage for the next launch.
    const saved = JSON.parse(storage.data[QUEUE_STORAGE_KEY] ?? "[]");
    expect(saved).toHaveLength(1);
    expect(saved[0].event).toMatchObject({ level: "fatal", contexts: { tags: { mechanism: "onerror", handled: "no" } } });

    // Next launch: the queued crash is sent and removed.
    resetGlobal();
    new ReactNativeClient({ dsn: "https://xrayradar.com/1", storage, integrations: false });
    await vi.waitFor(() => expect(storage.data[QUEUE_STORAGE_KEY]).toBeUndefined());
  });

  it("reports unhandled rejections on Hermes", async () => {
    let onUnhandled: ((id: number, r: unknown) => void) | undefined;
    g.HermesInternal = { enablePromiseRejectionTracker: (o: { onUnhandled: typeof onUnhandled }) => (onUnhandled = o.onUnhandled) };
    const transport = memoryTransport();
    const client = new ReactNativeClient({ transport, integrations: false });
    onUnhandled?.(1, new Error("rejected"));
    await tick();
    expect(transport.sent[0]).toMatchObject({ message: "Error: rejected", contexts: { tags: { mechanism: "unhandledrejection" } } });
    client.close();
    onUnhandled?.(2, "after close");
    await tick();
    expect(transport.sent).toHaveLength(1);
  });

  it("captures any thrown value without throwing", async () => {
    const transport = memoryTransport();
    const client = new ReactNativeClient({ transport, integrations: false });
    expect(() => client.captureException(undefined)).not.toThrow();
    expect(() => captureException(null)).not.toThrow();
    client.captureException("plain string");
    await tick();
    expect(transport.sent.map((e) => e.message)).toEqual(["Error: Non-Error value captured: undefined", "Error: plain string"]);
  });

  it("disables itself instead of throwing on an invalid DSN", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let client: ReactNativeClient | undefined;
    expect(() => (client = new ReactNativeClient({ dsn: "not a dsn", integrations: false }))).not.toThrow();
    expect(client?.enabled).toBe(false);
    expect(warn).toHaveBeenCalledWith("[XrayRadar] Disabled:", expect.stringContaining("Invalid DSN"));
    expect(client?.captureException(new Error("x"))).toBeNull();
    warn.mockRestore();
  });

  it("uses window error events on React Native Web", async () => {
    Platform.OS = "web";
    const listeners: Record<string, (e: unknown) => void> = {};
    const w = globalThis as { addEventListener?: unknown; removeEventListener?: unknown };
    const saved = [w.addEventListener, w.removeEventListener];
    w.addEventListener = (type: string, l: (e: unknown) => void) => (listeners[type] = l);
    w.removeEventListener = (type: string) => delete listeners[type];
    try {
      const transport = memoryTransport();
      const client = new ReactNativeClient({ transport, integrations: false });
      listeners["error"]?.({ error: new Error("web boom") });
      listeners["unhandledrejection"]?.({ reason: new Error("web rejected") });
      await tick();
      expect(transport.sent.map((e) => e.contexts?.tags?.["mechanism"])).toEqual(["onerror", "unhandledrejection"]);
      expect(transport.sent[0]?.contexts?.os).toEqual({ name: "Web" });
      expect(transport.sent[0]?.contexts?.runtime).toEqual({ name: "react-native-web", engine: "browser" });
      expect(transport.sent[0]?.contexts?.device).toMatchObject({ family: "Web" });
      client.close();
      expect(Object.keys(listeners)).toEqual([]);
    } finally {
      [w.addEventListener, w.removeEventListener] = saved;
    }
  });

  it("can turn off global handlers", () => {
    const eu = fakeErrorUtils();
    const before = eu.current();
    new ReactNativeClient({ transport: memoryTransport(), captureGlobalErrors: false, captureUnhandledRejections: false, integrations: false });
    expect(eu.current()).toBe(before);
  });

  it("installs integrations by default and removes everything on close", async () => {
    const eu = fakeErrorUtils();
    const origFetch = g.fetch;
    const origWarn = console.warn;
    const transport = memoryTransport();
    const client = new ReactNativeClient({ transport });
    expect(g.fetch).not.toBe(origFetch);
    expect(console.warn).not.toBe(origWarn);
    await fetch("https://api/x");
    expect(client.scope.getBreadcrumbs().map((b) => b.type)).toContain("http");
    client.close();
    expect(g.fetch).toBe(origFetch);
    expect(console.warn).toBe(origWarn);
    expect(eu.current()).toBe(eu.previous);
    expect(client.enabled).toBe(false);

    const some = new ReactNativeClient({ transport, integrations: { fetch: true } });
    expect(console.warn).toBe(origWarn);
    some.close();
  });

  it("does not record breadcrumbs for its own requests", async () => {
    const client = new ReactNativeClient({ dsn: "https://xrayradar.com/1", integrations: { fetch: true } });
    client.captureMessage("x");
    await tick();
    expect(client.scope.getBreadcrumbs().filter((b) => b.type === "http")).toHaveLength(0);
  });

  it("tracks navigation when enabled", () => {
    const transport = memoryTransport();
    const client = new ReactNativeClient({ transport, integrations: false });
    const ref = { addListener: () => () => {}, getCurrentRoute: () => ({ name: "Home" }) };
    client.trackNavigation(ref);
    expect(client.scope.getContext().tags).toMatchObject({ screen: "Home" });
    expect(new ReactNativeClient().trackNavigation(ref)).toBeTypeOf("function");
  });
});

describe("global API", () => {
  it("forwards to the client created by init and is safe before init", async () => {
    expect(getClient()).toBeNull();
    expect(captureException(new Error("x"))).toBeNull();
    expect(captureMessage("x")).toBeNull();
    await expect(flush()).resolves.toBeUndefined();
    expect(trackNavigationContainer({ addListener: () => () => {}, getCurrentRoute: () => undefined })).toBeTypeOf("function");
    addBreadcrumb("x");
    setUser(null);
    setTag("a", "b");
    setExtra("a", 1);
    setContext("a", {});

    const transport = memoryTransport();
    const first = init({ transport, integrations: false });
    const client = init({ transport, integrations: false });
    expect(first.enabled).toBe(false);
    expect(getClient()).toBe(client);
    setUser({ id: "1" });
    setTag("t", "1");
    setExtra("x", 2);
    setContext("c", { a: 1 });
    addBreadcrumb("crumb");
    trackNavigationContainer({ addListener: () => () => {}, getCurrentRoute: () => ({ name: "S" }) });
    captureException(new Error("e"));
    captureMessage("m");
    await flush();
    await tick();
    expect(transport.sent).toHaveLength(2);
    expect(transport.flush).toHaveBeenCalled();
    expect(transport.sent[1]?.contexts).toMatchObject({ user: { id: "1" }, tags: { t: "1", screen: "S" }, extra: { x: 2, c: { a: 1 } } });
  });

  it("re-sends events queued by an earlier session when the app returns to the foreground", async () => {
    const storage = memoryStorage({ [QUEUE_STORAGE_KEY]: JSON.stringify([{ event: makeEvent("old"), attempts: 0, queuedAt: Date.now() }]) });
    let online = false;
    g.fetch = vi.fn(async () => {
      if (!online) throw new TypeError("Network request failed");
      return { ok: true, status: 200 } as Response;
    });
    const { __emitAppState } = await import("react-native");
    // Retrying on foreground does not depend on the appState breadcrumb integration.
    init({ dsn: "https://xrayradar.com/1", storage, integrations: false });
    await tick();
    expect(storage.data[QUEUE_STORAGE_KEY]).toContain("old");
    online = true;
    __emitAppState("background");
    __emitAppState("active");
    await vi.waitFor(() => expect(storage.data[QUEUE_STORAGE_KEY]).toBeUndefined());
  });
});
