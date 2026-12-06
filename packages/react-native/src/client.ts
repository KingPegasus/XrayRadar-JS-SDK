import {
  Scope,
  eventFromException,
  eventFromMessage,
  normalizeLevel,
  shouldSample,
  type AppContext,
  type CaptureContextOptions,
  type DeviceContext,
  type ClientOptions,
  type EventPayload,
  type Level,
  type Transport,
  type UserContext,
} from "@xrayradar/core";
import { Platform } from "react-native";
import { collectContexts, screenContext, type MobileContexts } from "./device.js";
import {
  installGlobalErrorHandler,
  installRejectionTracker,
  installWebHandlers,
  toError,
  type Uninstall,
} from "./handlers.js";
import {
  instrumentAppState,
  instrumentConsole,
  instrumentFetch,
  type ReactNativeIntegrationsOptions,
} from "./integrations.js";
import { trackNavigation, type NavigationContainerRefLike } from "./navigation.js";
import { OfflineQueue, type StorageAdapter } from "./queue.js";
import { parseReactNativeStack } from "./stack.js";
import { ReactNativeTransport } from "./transport.js";
import { SDK_NAME, SDK_VERSION } from "./version.js";

export interface ReactNativeOptions extends Omit<ClientOptions, "integrations" | "serverName"> {
  /**
   * Build number shown with the release (e.g. the Android versionCode or iOS build number).
   * Sent as the `dist` tag.
   */
  dist?: string;
  /** App name, version, build and bundle id (e.g. from `expo-application`). */
  app?: AppContext;
  /**
   * Extra device details, merged over what React Native reports. React Native only knows
   * "iPhone"/"iPad" on iOS; pass e.g. `{ model: Device.modelName, name: Device.deviceName }` from `expo-device`.
   */
  device?: DeviceContext;
  /**
   * Storage for events that could not be sent, so they are retried after a restart,
   * including the event for a crash. Pass AsyncStorage (or anything with getItem/setItem).
   * Without it, unsent events are kept in memory only.
   */
  storage?: StorageAdapter;
  /** Most events kept for retry. Default: 30 */
  maxQueueSize?: number;
  /** Report uncaught JS errors through ErrorUtils. Default: true */
  captureGlobalErrors?: boolean;
  /** Report unhandled promise rejections (Hermes). Default: true */
  captureUnhandledRejections?: boolean;
  /** How long a fatal error may wait to be saved before the app is allowed to crash. Default: 2000 ms */
  fatalTimeoutMs?: number;
  /** Breadcrumb integrations. Default: all on (console, fetch breadcrumbs, app state). `false` turns all off. */
  integrations?: ReactNativeIntegrationsOptions | boolean;
  /** Request timeout in ms. Default: 10000 */
  timeout?: number;
}

type ResolvedOptions = Required<
  Pick<ReactNativeOptions, "dsn" | "authToken" | "debug" | "environment" | "release" | "sampleRate" | "maxBreadcrumbs">
> & {
  beforeSend: NonNullable<ClientOptions["beforeSend"]>;
};

let globalClient: ReactNativeClient | null = null;

function isDevBuild(): boolean {
  const dev = (globalThis as unknown as { __DEV__?: boolean }).__DEV__;
  return dev === true;
}

export class ReactNativeClient {
  readonly scope: Scope;
  readonly options: ResolvedOptions;
  private readonly _transport: Transport;
  private readonly _queue: OfflineQueue;
  private readonly _contexts: MobileContexts;
  private _enabled: boolean;
  private _uninstall: Uninstall[] = [];

  constructor(options: ReactNativeOptions = {}) {
    const isDev = isDevBuild();
    this.scope = new Scope();
    this.scope.maxBreadcrumbs = options.maxBreadcrumbs ?? 100;
    this._enabled = Boolean(options.dsn || options.transport || options.debug);
    this._queue = new OfflineQueue(this._enabled && !options.transport ? options.storage : undefined, {
      maxSize: options.maxQueueSize ?? 30,
    });
    this._transport = options.transport ?? this._createTransport(options);

    this.options = {
      dsn: options.dsn ?? "",
      authToken: options.authToken ?? "",
      debug: options.debug ?? false,
      environment: options.environment ?? (isDev ? "development" : "production"),
      release: options.release ?? "",
      sampleRate: Math.max(0, Math.min(1, options.sampleRate ?? 1)),
      maxBreadcrumbs: options.maxBreadcrumbs ?? 100,
      beforeSend: options.beforeSend ?? ((e: EventPayload) => e),
    };

    this._contexts = collectContexts(options.app);
    if (options.device) this._contexts.device = { ...this._contexts.device, ...options.device };
    this.scope.applyToContext({ environment: this.options.environment, release: this.options.release });
    if (options.dist) this.scope.setTag("dist", options.dist);

    if (!this._enabled) return;

    const onRejection = (reason: unknown) => {
      if (!this._enabled) return;
      this.captureException(reason, { level: "error", context: { tags: { mechanism: "unhandledrejection" } } });
    };
    if (Platform.OS === "web") {
      // React Native Web: no ErrorUtils / Hermes, so use the window's error events.
      this._uninstall.push(
        installWebHandlers(
          (error) => {
            if (options.captureGlobalErrors !== false) void this._captureUncaught(error, false);
          },
          (reason) => {
            if (options.captureUnhandledRejections !== false) onRejection(reason);
          }
        )
      );
    } else {
      if (options.captureGlobalErrors !== false) {
        this._uninstall.push(
          installGlobalErrorHandler((error, isFatal) => this._captureUncaught(error, isFatal), {
            fatalTimeoutMs: options.fatalTimeoutMs,
            isDev,
          })
        );
      }
      if (options.captureUnhandledRejections !== false) installRejectionTracker(onRejection, { isDev });
    }

    const integrations: ReactNativeIntegrationsOptions =
      options.integrations === false
        ? {}
        : options.integrations === true || options.integrations === undefined
          ? { console: true, fetch: true, appState: true }
          : options.integrations;
    if (integrations.console) this._uninstall.push(instrumentConsole(this));
    if (integrations.fetch) {
      const ignore = this.options.dsn ? this.options.dsn.replace(/\/[^/]*$/, "") : undefined;
      this._uninstall.push(instrumentFetch(this, integrations.fetch, ignore));
    }
    // Retry queued events whenever the app returns to the foreground, whether or not
    // app-state breadcrumbs are on.
    this._uninstall.push(
      instrumentAppState(this, { breadcrumbs: Boolean(integrations.appState), onActive: () => void this.flush() })
    );

    // Send whatever a previous session could not (e.g. the crash that ended it).
    void this.flush();
  }

  get enabled(): boolean {
    return this._enabled;
  }

  /** Report an error. Values that are not Errors (strings, undefined, plain objects) are wrapped in one. */
  captureException(
    error: unknown,
    options?: { level?: Level; message?: string } & CaptureContextOptions
  ): string | null {
    const payload = this._buildException(toError(error), options);
    if (!payload) return null;
    return this._dispatch(payload, false);
  }

  captureMessage(message: string, options?: { level?: Level } & CaptureContextOptions): string | null {
    if (!this._enabled || !shouldSample(this.options.sampleRate)) return null;
    const level = normalizeLevel(options?.level ?? "error");
    const payload = this._decorate(eventFromMessage(message, level, this._scopeFor(options)));
    return this._dispatch(payload, false);
  }

  addBreadcrumb(
    message: string,
    options?: { category?: string; level?: Level; data?: Record<string, unknown>; type?: string }
  ): void {
    if (!this._enabled) return;
    this.scope.addBreadcrumb(message, options);
  }

  clearBreadcrumbs(): void {
    this.scope.clearBreadcrumbs();
  }

  setUser(user: (UserContext & { [key: string]: unknown }) | null): void {
    if (!this._enabled) return;
    this.scope.setUser(user);
  }

  setTag(key: string, value: string): void {
    if (!this._enabled) return;
    this.scope.setTag(key, value);
  }

  setExtra(key: string, value: unknown): void {
    if (!this._enabled) return;
    this.scope.setExtra(key, value);
  }

  setContext(key: string, data: Record<string, unknown>): void {
    if (!this._enabled) return;
    this.scope.setContext(key, data);
  }

  /** Track screen changes from a React Navigation (or expo-router) container ref. */
  trackNavigation(ref: NavigationContainerRefLike): Uninstall {
    if (!this._enabled) return () => {};
    const off = trackNavigation(this, ref);
    this._uninstall.push(off);
    return off;
  }

  /** Retry events that could not be sent yet. */
  async flush(): Promise<void> {
    try {
      await this._transport.flush?.();
    } catch {
      // ignore
    }
  }

  /** Stop capturing and remove every handler and instrumentation this client installed. */
  close(): void {
    this._enabled = false;
    this._queue.close();
    for (const u of this._uninstall.splice(0)) {
      try {
        u();
      } catch {
        // ignore
      }
    }
    void this._transport.close?.();
  }

  private _createTransport(options: ReactNativeOptions): Transport {
    if (!options.dsn) return { sendEvent: () => {} };
    try {
      return new ReactNativeTransport(options.dsn, {
        authToken: options.authToken,
        timeout: options.timeout,
        queue: this._queue,
        debug: options.debug,
      });
    } catch (err) {
      // A bad DSN must never crash the app: report nothing and say why.
      console.warn("[XrayRadar] Disabled:", err instanceof Error ? err.message : String(err));
      this._enabled = false;
      return { sendEvent: () => {} };
    }
  }

  private _captureUncaught(error: Error, isFatal: boolean): Promise<void> | void {
    const payload = this._buildException(error, {
      level: isFatal ? "fatal" : "error",
      context: { tags: { mechanism: "onerror", handled: "no" } },
    });
    if (!payload) return;
    return this._dispatchAsync(payload, isFatal);
  }

  private _buildException(
    error: Error,
    options?: { level?: Level; message?: string } & CaptureContextOptions
  ): EventPayload | null {
    if (!this._enabled || !shouldSample(this.options.sampleRate)) return null;
    const payload = eventFromException(error, options?.level ?? "error", options?.message, this._scopeFor(options));
    const frames = parseReactNativeStack(error.stack);
    const first = payload.exception?.values[0];
    if (first) first.stacktrace = { frames };
    // Group on the innermost app frame where the error was thrown, so errors raised inside
    // native code (e.g. JSON.parse) still group by the app function that called it.
    const top = [...frames].reverse().find((f) => f.in_app && f.function !== "?")?.function ?? frames[frames.length - 1]?.function;
    payload.fingerprint = [error.name, error.message, top].filter(
      (x): x is string => typeof x === "string" && x.length > 0 && x !== "?"
    );
    return this._decorate(payload);
  }

  private _decorate(payload: EventPayload): EventPayload {
    payload.platform = "react-native";
    payload.sdk = { name: SDK_NAME, version: SDK_VERSION };
    payload.contexts = {
      ...payload.contexts,
      device: { ...this._contexts.device, ...screenContext() },
      os: this._contexts.os,
      runtime: this._contexts.runtime,
      ...(this._contexts.app ? { app: this._contexts.app } : {}),
    };
    return payload;
  }

  private _dispatch(payload: EventPayload, fatal: boolean): string {
    void this._dispatchAsync(payload, fatal);
    return payload.event_id;
  }

  private async _dispatchAsync(payload: EventPayload, fatal: boolean): Promise<void> {
    let event: EventPayload | null;
    try {
      event = await this.options.beforeSend(payload);
    } catch {
      event = payload;
    }
    if (!event) return;
    if (this.options.debug) console.warn("[XrayRadar] Sending event", event.event_id, event.message);
    try {
      if (fatal && this._transport instanceof ReactNativeTransport) await this._transport.persistAndSend(event);
      else await this._transport.sendEvent(event);
    } catch {
      // never throw from reporting
    }
  }

  private _scopeFor(options?: CaptureContextOptions): Scope {
    if (!options?.context && !options?.breadcrumbs) return this.scope;
    const s = this.scope.clone();
    if (options.context) s.applyToContext(options.context);
    for (const b of options.breadcrumbs ?? []) {
      s.addBreadcrumb(b.message, { category: b.category, level: b.level, data: b.data, type: b.type, timestamp: b.timestamp });
    }
    return s;
  }
}

export function init(options?: ReactNativeOptions): ReactNativeClient {
  globalClient?.close();
  const client = new ReactNativeClient(options);
  globalClient = client;
  return client;
}

export function getClient(): ReactNativeClient | null {
  return globalClient;
}

export function resetGlobal(): void {
  globalClient?.close();
  globalClient = null;
}

export function captureException(
  error: unknown,
  options?: { level?: Level; message?: string } & CaptureContextOptions
): string | null {
  return globalClient?.captureException(error, options) ?? null;
}

export function captureMessage(message: string, options?: { level?: Level } & CaptureContextOptions): string | null {
  return globalClient?.captureMessage(message, options) ?? null;
}

export function addBreadcrumb(
  message: string,
  options?: { category?: string; level?: Level; data?: Record<string, unknown>; type?: string }
): void {
  globalClient?.addBreadcrumb(message, options);
}

export function setUser(user: (UserContext & { [key: string]: unknown }) | null): void {
  globalClient?.setUser(user);
}

export function setTag(key: string, value: string): void {
  globalClient?.setTag(key, value);
}

export function setExtra(key: string, value: unknown): void {
  globalClient?.setExtra(key, value);
}

export function setContext(key: string, data: Record<string, unknown>): void {
  globalClient?.setContext(key, data);
}

export function flush(): Promise<void> {
  return globalClient?.flush() ?? Promise.resolve();
}

export function trackNavigationContainer(ref: NavigationContainerRefLike): Uninstall {
  return globalClient?.trackNavigation(ref) ?? (() => {});
}
