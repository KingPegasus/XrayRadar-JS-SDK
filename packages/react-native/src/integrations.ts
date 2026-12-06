import { AppState } from "react-native";
import type { Level } from "@xrayradar/core";
import type { Uninstall } from "./handlers.js";

/** What integrations need from the client. */
export interface BreadcrumbSink {
  addBreadcrumb(
    message: string,
    options?: { category?: string; level?: Level; data?: Record<string, unknown>; type?: string }
  ): void;
  captureException(
    error: Error,
    options?: { level?: Level; message?: string; context?: { extra?: Record<string, unknown> } }
  ): string | null;
}

export interface FetchIntegrationOptions {
  /** Add an `http` breadcrumb per request. Default: true */
  breadcrumbs?: boolean;
  /** Capture an event for failing requests. Default: false */
  captureErrors?: boolean;
  /** Status codes that count as failures when `captureErrors` is on. Default: 500–599 */
  captureStatusCodes?: Array<number | [number, number]>;
}

export interface ReactNativeIntegrationsOptions {
  /** Breadcrumbs for console.debug/info/warn/error. Default: true */
  console?: boolean;
  /** Breadcrumbs (and optional capture) for fetch requests. Default: true (breadcrumbs only) */
  fetch?: boolean | FetchIntegrationOptions;
  /** Breadcrumbs when the app moves between foreground and background. Default: true */
  appState?: boolean;
}

const OWN_PREFIX = "[XrayRadar]";

export function instrumentConsole(client: BreadcrumbSink): Uninstall {
  const c = console as unknown as Record<string, (...args: unknown[]) => void>;
  const methods: Array<[string, Level]> = [
    ["debug", "debug"],
    ["info", "info"],
    ["warn", "warning"],
    ["error", "error"],
  ];
  const originals: Record<string, (...args: unknown[]) => void> = {};
  for (const [method, level] of methods) {
    const orig = c[method];
    if (typeof orig !== "function") continue;
    originals[method] = orig;
    c[method] = (...args: unknown[]) => {
      try {
        const msg = args.map((a) => (typeof a === "string" ? a : safeStringify(a))).join(" ");
        if (!msg.startsWith(OWN_PREFIX)) {
          client.addBreadcrumb(msg.slice(0, 1000), { type: "console", category: "console", level, data: { method } });
        }
      } catch {
        // never let breadcrumbs break logging
      }
      return orig.apply(console, args);
    };
  }
  return () => {
    for (const [method, orig] of Object.entries(originals)) c[method] = orig;
  };
}

export function instrumentFetch(
  client: BreadcrumbSink,
  opt: boolean | FetchIntegrationOptions | undefined,
  ignoreUrlPrefix?: string
): Uninstall {
  if (!opt) return () => {};
  const options: Required<FetchIntegrationOptions> = {
    breadcrumbs: true,
    captureErrors: false,
    captureStatusCodes: [[500, 599]],
    ...(typeof opt === "object" ? opt : {}),
  };
  const g = globalThis as unknown as { fetch?: typeof fetch };
  const orig = g.fetch;
  if (typeof orig !== "function") return () => {};

  const wrapped = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = requestUrl(input);
    const method = (init?.method ?? (isRequest(input) ? input.method : undefined) ?? "GET").toUpperCase();
    if (ignoreUrlPrefix && url.startsWith(ignoreUrlPrefix)) return orig(input, init);
    const clean = stripQuery(url);
    const started = Date.now();
    try {
      const res = await orig(input, init);
      const duration_ms = Date.now() - started;
      if (options.breadcrumbs) {
        client.addBreadcrumb(`${method} ${clean}`, {
          type: "http",
          category: "fetch",
          level: res.ok ? "info" : "warning",
          data: { method, url: clean, status: res.status, duration_ms },
        });
      }
      if (options.captureErrors && matchesStatus(res.status, options.captureStatusCodes)) {
        client.captureException(new Error(`HTTP ${res.status} for ${method} ${clean}`), {
          message: "Fetch request failed",
          context: { extra: { url: clean, method, http_status: res.status, duration_ms } },
        });
      }
      return res;
    } catch (err) {
      const duration_ms = Date.now() - started;
      if (options.breadcrumbs) {
        client.addBreadcrumb(`${method} ${clean}`, {
          type: "http",
          category: "fetch",
          level: "error",
          data: { method, url: clean, error: String((err as { message?: unknown })?.message ?? err), duration_ms },
        });
      }
      if (options.captureErrors) {
        client.captureException(err instanceof Error ? err : new Error(String(err)), {
          message: "Fetch request threw",
          context: { extra: { url: clean, method, duration_ms } },
        });
      }
      throw err;
    }
  };
  g.fetch = wrapped as typeof fetch;
  return () => {
    if (g.fetch === wrapped) g.fetch = orig;
  };
}

export function instrumentAppState(client: BreadcrumbSink, onActive?: () => void): Uninstall {
  if (!AppState || typeof AppState.addEventListener !== "function") return () => {};
  let previous: string = AppState.currentState ?? "unknown";
  const sub = AppState.addEventListener("change", (next) => {
    if (next === previous) return;
    client.addBreadcrumb(`App state: ${previous} → ${next}`, {
      type: "navigation",
      category: "app.lifecycle",
      level: "info",
      data: { from: previous, to: next },
    });
    previous = next;
    if (next === "active") onActive?.();
  });
  return () => sub.remove();
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (isRequest(input)) return input.url;
  return String(input);
}

function isRequest(input: unknown): input is Request {
  return typeof input === "object" && input !== null && "url" in input && "method" in input;
}

function stripQuery(url: string): string {
  return url.split(/[?#]/)[0] ?? url;
}

function matchesStatus(status: number, ranges: Array<number | [number, number]>): boolean {
  return ranges.some((r) => (typeof r === "number" ? status === r : status >= r[0] && status <= r[1]));
}

function safeStringify(v: unknown): string {
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}
