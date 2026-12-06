import { afterEach, describe, expect, it, vi } from "vitest";
import { __emitAppState, __appStateListenerCount } from "react-native";
import { instrumentAppState, instrumentConsole, instrumentFetch, type BreadcrumbSink } from "./integrations.js";

function sink() {
  return { addBreadcrumb: vi.fn(), captureException: vi.fn(() => "id") } satisfies BreadcrumbSink;
}

const g = globalThis as unknown as { fetch: typeof fetch };
const realFetch = g.fetch;
afterEach(() => {
  g.fetch = realFetch;
});

describe("instrumentConsole", () => {
  it("adds breadcrumbs, skips the SDK's own logs, and restores console", () => {
    const s = sink();
    const origWarn = console.warn;
    const spy = vi.fn();
    console.warn = spy;
    const off = instrumentConsole(s);
    console.warn("careful", { a: 1 }, new Error("e"));
    console.warn("[XrayRadar] internal");
    expect(spy).toHaveBeenCalledTimes(2);
    expect(s.addBreadcrumb).toHaveBeenCalledTimes(1);
    expect(s.addBreadcrumb).toHaveBeenCalledWith('careful {"a":1} Error: e', expect.objectContaining({ level: "warning", type: "console" }));
    off();
    expect(console.warn).toBe(spy);
    console.warn = origWarn;
  });
});

describe("instrumentFetch", () => {
  it("records breadcrumbs without query strings and restores fetch", async () => {
    const s = sink();
    g.fetch = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
    const off = instrumentFetch(s, true);
    await fetch("https://api.example.com/items?token=secret", { method: "post" });
    expect(s.addBreadcrumb).toHaveBeenCalledWith(
      "POST https://api.example.com/items",
      expect.objectContaining({ type: "http", data: expect.objectContaining({ status: 200, url: "https://api.example.com/items" }) })
    );
    off();
    expect(vi.isMockFunction(g.fetch)).toBe(true);
  });

  it("captures failing statuses and thrown errors when captureErrors is on", async () => {
    const s = sink();
    let fail = false;
    g.fetch = vi.fn(async () => {
      if (fail) throw new TypeError("Network request failed");
      return { ok: false, status: 502 } as Response;
    });
    instrumentFetch(s, { captureErrors: true });
    await fetch({ url: "https://api/x", method: "GET" } as Request);
    expect(s.captureException).toHaveBeenCalledWith(expect.objectContaining({ message: "HTTP 502 for GET https://api/x" }), expect.anything());
    fail = true;
    await expect(fetch("https://api/y")).rejects.toThrow("Network request failed");
    expect(s.captureException).toHaveBeenCalledTimes(2);
    expect(s.addBreadcrumb).toHaveBeenLastCalledWith("GET https://api/y", expect.objectContaining({ level: "error" }));
  });

  it("ignores the XrayRadar server and does nothing when disabled", async () => {
    const s = sink();
    g.fetch = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
    expect(instrumentFetch(s, false)).toBeTypeOf("function");
    instrumentFetch(s, true, "https://xrayradar.com");
    await fetch("https://xrayradar.com/api/1/store/");
    expect(s.addBreadcrumb).not.toHaveBeenCalled();
  });
});

describe("instrumentAppState", () => {
  it("adds lifecycle breadcrumbs and calls onActive when returning to the foreground", () => {
    const s = sink();
    const onActive = vi.fn();
    const off = instrumentAppState(s, { onActive });
    __emitAppState("background");
    __emitAppState("background");
    __emitAppState("active");
    expect(s.addBreadcrumb).toHaveBeenCalledTimes(2);
    expect(s.addBreadcrumb).toHaveBeenNthCalledWith(1, "App state: active → background", expect.objectContaining({ category: "app.lifecycle" }));
    expect(onActive).toHaveBeenCalledTimes(1);
    const before = __appStateListenerCount();
    off();
    expect(__appStateListenerCount()).toBe(before - 1);
  });

  it("still calls onActive with breadcrumbs off", () => {
    const s = sink();
    const onActive = vi.fn();
    const off = instrumentAppState(s, { breadcrumbs: false, onActive });
    __emitAppState("background");
    __emitAppState("active");
    expect(s.addBreadcrumb).not.toHaveBeenCalled();
    expect(onActive).toHaveBeenCalledTimes(1);
    off();
  });
});

describe("integration guards", () => {
  it("does not undo a console wrapper installed after it", () => {
    const s = sink();
    const orig = console.info;
    const off = instrumentConsole(s);
    const later = vi.fn();
    console.info = later;
    off();
    expect(console.info).toBe(later);
    console.info = orig;
  });

  it("treats undefined fetch options as defaults", async () => {
    const s = sink();
    g.fetch = vi.fn(async () => ({ ok: false, status: 500 }) as Response);
    instrumentFetch(s, { breadcrumbs: undefined, captureErrors: true, captureStatusCodes: undefined });
    await expect(fetch("https://api/z")).resolves.toMatchObject({ status: 500 });
    expect(s.captureException).toHaveBeenCalledTimes(1);
    expect(s.addBreadcrumb).toHaveBeenCalledTimes(1);
  });

  it("never rejects the app's request when reporting fails", async () => {
    const s = sink();
    s.addBreadcrumb.mockImplementation(() => {
      throw new Error("sink broke");
    });
    g.fetch = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
    instrumentFetch(s, true);
    await expect(fetch("https://api/ok")).resolves.toMatchObject({ status: 200 });
  });
});
