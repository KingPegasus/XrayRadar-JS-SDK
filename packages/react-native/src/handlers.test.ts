import { afterEach, describe, expect, it, vi } from "vitest";
import { installGlobalErrorHandler, installRejectionTracker, installWebHandlers, toError, type GlobalHandler } from "./handlers.js";

type G = { ErrorUtils?: unknown; HermesInternal?: unknown };
const g = globalThis as unknown as G;

function fakeErrorUtils(previous?: GlobalHandler) {
  let handler: GlobalHandler | undefined = previous;
  const eu = {
    getGlobalHandler: () => handler,
    setGlobalHandler: (h: GlobalHandler) => {
      handler = h;
    },
    fire: (e: unknown, fatal?: boolean) => handler?.(e, fatal),
  };
  g.ErrorUtils = eu;
  return eu;
}

afterEach(() => {
  delete g.ErrorUtils;
  delete g.HermesInternal;
  vi.useRealTimers();
});

describe("installGlobalErrorHandler", () => {
  it("is a no-op without ErrorUtils", () => {
    expect(() => installGlobalErrorHandler(() => {})()).not.toThrow();
  });

  it("reports, then calls the previous handler right away for non-fatal errors", () => {
    const previous = vi.fn();
    const eu = fakeErrorUtils(previous);
    const onError = vi.fn(async () => new Promise<void>(() => {}));
    installGlobalErrorHandler(onError);
    eu.fire(new Error("x"), false);
    expect(onError).toHaveBeenCalledWith(expect.any(Error), false);
    expect(previous).toHaveBeenCalledTimes(1);
  });

  it("waits for the report before the previous handler on a fatal release error", async () => {
    const previous = vi.fn();
    const eu = fakeErrorUtils(previous);
    let finish!: () => void;
    installGlobalErrorHandler(() => new Promise<void>((r) => (finish = r)));
    eu.fire(new Error("fatal"), true);
    expect(previous).not.toHaveBeenCalled();
    finish();
    await new Promise((r) => setTimeout(r, 0));
    expect(previous).toHaveBeenCalledTimes(1);
  });

  it("lets the app crash after fatalTimeoutMs if the report hangs", async () => {
    vi.useFakeTimers();
    const previous = vi.fn();
    const eu = fakeErrorUtils(previous);
    installGlobalErrorHandler(() => new Promise<void>(() => {}), { fatalTimeoutMs: 100 });
    eu.fire(new Error("fatal"), true);
    await vi.advanceTimersByTimeAsync(99);
    expect(previous).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(previous).toHaveBeenCalledTimes(1);
  });

  it("does not wait in dev, so the red box shows at once", () => {
    const previous = vi.fn();
    const eu = fakeErrorUtils(previous);
    installGlobalErrorHandler(() => new Promise<void>(() => {}), { isDev: true });
    eu.fire(new Error("fatal"), true);
    expect(previous).toHaveBeenCalledTimes(1);
  });

  it("does not report errors thrown while reporting, and survives a throwing reporter", () => {
    const previous = vi.fn();
    const eu = fakeErrorUtils(previous);
    let calls = 0;
    installGlobalErrorHandler(() => {
      calls++;
      eu.fire(new Error("inner"), false);
      throw new Error("reporter broke");
    });
    eu.fire(new Error("outer"), false);
    expect(calls).toBe(1);
    expect(previous).toHaveBeenCalledTimes(2);
  });

  it("holds a second error until the fatal save settles", async () => {
    const previous = vi.fn();
    const eu = fakeErrorUtils(previous);
    let finish: () => void = () => {};
    const save = new Promise<void>((resolve) => (finish = resolve));
    const onError = vi.fn((_e: Error, fatal: boolean) => (fatal ? save : undefined));
    installGlobalErrorHandler(onError, { fatalTimeoutMs: 10_000 });
    eu.fire(new Error("fatal"), true);
    eu.fire(new Error("follow-up"), false);
    expect(onError).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    expect(previous).not.toHaveBeenCalled();
    finish();
    await vi.waitFor(() => expect(previous).toHaveBeenCalledTimes(2));
    expect(previous.mock.calls[0]?.[0]).toMatchObject({ message: "fatal" });
  });

  it("restores the previous handler on uninstall", () => {
    const previous = vi.fn();
    const eu = fakeErrorUtils(previous);
    const off = installGlobalErrorHandler(() => {});
    expect(eu.getGlobalHandler()).not.toBe(previous);
    off();
    expect(eu.getGlobalHandler()).toBe(previous);
  });
});

describe("installRejectionTracker", () => {
  it("returns false without Hermes", () => {
    expect(installRejectionTracker(() => {})).toBe(false);
    g.HermesInternal = { hasPromise: () => false, enablePromiseRejectionTracker: vi.fn() };
    expect(installRejectionTracker(() => {})).toBe(false);
  });

  it("reports unhandled rejections through Hermes and warns in dev", () => {
    let opts: { onUnhandled: (id: number, r: unknown) => void; onHandled: (id: number) => void } | undefined;
    g.HermesInternal = {
      hasPromise: () => true,
      enablePromiseRejectionTracker: (o: typeof opts) => {
        opts = o;
      },
    };
    const onRejection = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(installRejectionTracker(onRejection, { isDev: true })).toBe(true);
    opts!.onUnhandled(1, "nope");
    opts!.onHandled(1);
    expect(onRejection).toHaveBeenCalledWith("nope");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("installWebHandlers", () => {
  it("is a no-op without window events", () => {
    const w = globalThis as { addEventListener?: unknown };
    const saved = w.addEventListener;
    w.addEventListener = undefined;
    try {
      expect(() => installWebHandlers(vi.fn(), vi.fn())()).not.toThrow();
    } finally {
      w.addEventListener = saved;
    }
  });

  it("reports window errors and unhandled rejections", () => {
    const listeners: Record<string, (e: unknown) => void> = {};
    const w = globalThis as { addEventListener?: unknown; removeEventListener?: unknown };
    const saved = [w.addEventListener, w.removeEventListener];
    w.addEventListener = (type: string, l: (e: unknown) => void) => (listeners[type] = l);
    w.removeEventListener = (type: string) => delete listeners[type];
    try {
      const onError = vi.fn();
      const onRejection = vi.fn();
      const off = installWebHandlers(onError, onRejection);
      listeners["error"]?.({ error: new Error("boom") });
      listeners["error"]?.({ message: "Script error." });
      listeners["unhandledrejection"]?.({ reason: "nope" });
      expect(onError.mock.calls.map((c) => (c[0] as Error).message)).toEqual(["boom", "Script error."]);
      expect(onRejection).toHaveBeenCalledWith("nope");
      off();
      expect(Object.keys(listeners)).toEqual([]);
    } finally {
      [w.addEventListener, w.removeEventListener] = saved;
    }
  });
});

describe("toError", () => {
  it("keeps Errors and converts other values", () => {
    const e = new Error("a");
    expect(toError(e)).toBe(e);
    expect(toError("text").message).toBe("text");
    expect(toError({ a: 1 }).message).toBe('{"a":1}');
    const fromObj = toError({ message: "m", name: "Custom", stack: "Custom: m\n    at f (x:1:2)" });
    expect(fromObj).toMatchObject({ message: "m", name: "Custom" });
    expect(fromObj.stack).toContain("at f");
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(toError(circular).message).toBe("[object Object]");
    expect(toError(undefined).message).toBe("Non-Error value captured: undefined");
    expect(toError(null).message).toBe("Non-Error value captured: null");
  });
});
