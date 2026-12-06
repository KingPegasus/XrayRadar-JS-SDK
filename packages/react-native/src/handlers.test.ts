import { afterEach, describe, expect, it, vi } from "vitest";
import { installGlobalErrorHandler, installRejectionTracker, toError, type GlobalHandler } from "./handlers.js";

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
  });
});
