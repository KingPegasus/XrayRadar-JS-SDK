export type GlobalHandler = (error: unknown, isFatal?: boolean) => void;

interface ErrorUtilsLike {
  getGlobalHandler?: () => GlobalHandler | undefined;
  setGlobalHandler: (handler: GlobalHandler) => void;
}

interface HermesInternalLike {
  hasPromise?: () => boolean;
  enablePromiseRejectionTracker?: (options: {
    allRejections: boolean;
    onUnhandled: (id: number, rejection: unknown) => void;
    onHandled: (id: number) => void;
  }) => void;
}

export type Uninstall = () => void;

const g = globalThis as unknown as {
  ErrorUtils?: ErrorUtilsLike;
  HermesInternal?: HermesInternalLike;
};

/**
 * Route uncaught JS errors to `onError`, then on to React Native's own handler
 * (red box in dev, crash in release). For fatal errors in release, React Native's
 * handler runs only after `onError` resolves or `fatalTimeoutMs` passes, so the
 * event can be saved before the app goes down.
 */
export function installGlobalErrorHandler(
  onError: (error: Error, isFatal: boolean) => Promise<void> | void,
  options: { fatalTimeoutMs?: number; isDev?: boolean } = {}
): Uninstall {
  const errorUtils = g.ErrorUtils;
  if (!errorUtils || typeof errorUtils.setGlobalHandler !== "function") return () => {};

  const previous = errorUtils.getGlobalHandler?.();
  const timeoutMs = options.fatalTimeoutMs ?? 2000;
  const isDev = options.isDev ?? false;
  // True only while onError runs synchronously: an error thrown from inside reporting.
  let reporting = false;
  // Set while a fatal error is being saved: later errors wait for it too, so React Native's
  // handler (which crashes the app on a fatal error) never runs before that save settles.
  let waiting: Promise<void> | null = null;

  const handler: GlobalHandler = (error, isFatal) => {
    if (reporting) {
      previous?.(error, isFatal);
      return;
    }
    reporting = true;
    let pending: Promise<void> | void;
    try {
      pending = onError(toError(error), Boolean(isFatal));
    } catch {
      pending = undefined;
    } finally {
      reporting = false;
    }

    if (!isDev && (isFatal || waiting)) {
      const saves = Promise.all([waiting, pending]).then(
        () => {},
        () => {}
      );
      const wait = withTimeout(saves, timeoutMs);
      waiting = wait;
      void wait.then(() => {
        if (waiting === wait) waiting = null;
        previous?.(error, isFatal);
      });
    } else {
      // Dev, or non-fatal: show the red box / log immediately; the send continues in the background.
      void Promise.resolve(pending).catch(() => {});
      previous?.(error, isFatal);
    }
  };

  errorUtils.setGlobalHandler(handler);
  return () => {
    if (errorUtils.getGlobalHandler?.() === handler && previous) errorUtils.setGlobalHandler(previous);
  };
}

/**
 * Report unhandled promise rejections. Uses Hermes' rejection tracker, the default
 * engine since React Native 0.70. On JavaScriptCore this is a no-op and returns false.
 *
 * This replaces React Native's dev-only tracker, so in dev the rejection is still
 * logged with `console.warn`, as React Native would.
 */
export function installRejectionTracker(
  onRejection: (reason: unknown) => void,
  options: { isDev?: boolean } = {}
): boolean {
  const hermes = g.HermesInternal;
  if (!hermes?.enablePromiseRejectionTracker || (hermes.hasPromise && !hermes.hasPromise())) return false;
  hermes.enablePromiseRejectionTracker({
    allRejections: true,
    onUnhandled: (id, rejection) => {
      if (options.isDev) console.warn(`Possible unhandled promise rejection (id: ${id}):`, rejection);
      onRejection(rejection);
    },
    onHandled: () => {},
  });
  return true;
}

interface WindowLike {
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

/**
 * React Native Web (Expo web) has no ErrorUtils or Hermes: listen to the window's
 * `error` and `unhandledrejection` events instead.
 */
export function installWebHandlers(
  onError: (error: Error) => void,
  onRejection: (reason: unknown) => void
): Uninstall {
  const w = globalThis as unknown as Partial<WindowLike>;
  if (typeof w.addEventListener !== "function" || typeof w.removeEventListener !== "function") return () => {};
  const onWindowError = (event: unknown) => {
    const e = event as { error?: unknown; message?: unknown };
    onError(toError(e.error ?? e.message ?? "Unknown error"));
  };
  const onWindowRejection = (event: unknown) => onRejection((event as { reason?: unknown }).reason);
  w.addEventListener("error", onWindowError);
  w.addEventListener("unhandledrejection", onWindowRejection);
  return () => {
    w.removeEventListener?.("error", onWindowError);
    w.removeEventListener?.("unhandledrejection", onWindowRejection);
  };
}

export function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (value === undefined || value === null) return new Error(`Non-Error value captured: ${String(value)}`);
  if (typeof value === "object" && value !== null && "message" in value) {
    const v = value as { message?: unknown; name?: unknown; stack?: unknown };
    const e = new Error(String(v.message));
    if (typeof v.name === "string") e.name = v.name;
    if (typeof v.stack === "string") e.stack = v.stack;
    return e;
  }
  return new Error(typeof value === "string" ? value : safeString(value));
}

function safeString(v: unknown): string {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

function withTimeout(p: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    p.then(
      () => {
        clearTimeout(t);
        resolve();
      },
      () => {
        clearTimeout(t);
        resolve();
      }
    );
  });
}
