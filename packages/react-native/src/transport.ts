import type { EventPayload, Transport } from "@xrayradar/core";
import { parseDsn } from "./dsn.js";
import { OfflineQueue } from "./queue.js";
import { SDK_VERSION } from "./version.js";

/** Rough limit, in characters of JSON, before the payload is trimmed. */
const MAX_PAYLOAD_CHARS = 100 * 1024;

export type SendResult = "sent" | "retry" | "dropped";

export interface ReactNativeTransportOptions {
  authToken?: string;
  timeout?: number;
  queue?: OfflineQueue;
  debug?: boolean;
  /** Defaults to the global `fetch` as it is when the transport is created (before breadcrumb instrumentation). */
  fetchImpl?: typeof fetch;
}

/**
 * HTTP transport for React Native: sends with `fetch`, and puts events that could not
 * be delivered (no network, timeout, 5xx, 429) in the offline queue to retry later.
 */
export class ReactNativeTransport implements Transport {
  readonly queue: OfflineQueue;
  private readonly url: string;
  private readonly authToken: string;
  private readonly timeout: number;
  private readonly debug: boolean;
  private readonly fetchImpl: typeof fetch | undefined;
  private _flushing: Promise<void> | null = null;

  constructor(dsn: string, options: ReactNativeTransportOptions = {}) {
    const { serverUrl, projectId } = parseDsn(dsn);
    this.url = `${serverUrl}/api/${projectId}/store/`;
    this.authToken = options.authToken ?? "";
    this.timeout = options.timeout ?? 10_000;
    this.debug = options.debug ?? false;
    this.queue = options.queue ?? new OfflineQueue(undefined);
    const g = globalThis as unknown as { fetch?: typeof fetch };
    this.fetchImpl = options.fetchImpl ?? (typeof g.fetch === "function" ? g.fetch.bind(globalThis) : undefined);
  }

  /** Send now; queue for retry if delivery fails for a reason that may pass. */
  async sendEvent(event: EventPayload): Promise<void> {
    const result = await this.send(event);
    if (result === "retry") await this.queue.add(event);
  }

  /** Save first, then try to send. Used for fatal errors, when the app may die mid-request. */
  async persistAndSend(event: EventPayload): Promise<void> {
    await this.queue.add(event);
    const result = await this.send(event);
    if (result !== "retry") await this.queue.remove(event.event_id);
  }

  /** Retry queued events, oldest first. Stops at the first one that still cannot be sent. */
  flush(): Promise<void> {
    if (!this._flushing) {
      this._flushing = this._flushQueue().finally(() => {
        this._flushing = null;
      });
    }
    return this._flushing;
  }

  async send(event: EventPayload): Promise<SendResult> {
    if (!this.fetchImpl) return "retry";
    let body = JSON.stringify(event);
    if (body.length > MAX_PAYLOAD_CHARS) body = JSON.stringify(truncatePayload(event));

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "User-Agent": `xrayradar-react-native/${SDK_VERSION}`,
    };
    if (this.authToken) headers["X-Xrayradar-Token"] = this.authToken;

    const controller = typeof AbortController === "function" ? new AbortController() : undefined;
    const timer = setTimeout(() => controller?.abort(), this.timeout);
    try {
      const res = await this.fetchImpl(this.url, { method: "POST", headers, body, signal: controller?.signal });
      if (res.ok) return "sent";
      if (res.status === 429 || res.status >= 500) {
        this._warn(`Send failed (${res.status}); will retry.`);
        return "retry";
      }
      // 4xx: bad token, unknown project, invalid payload. Retrying will not help.
      this._warn(`Event rejected (${res.status}); dropped.`);
      return "dropped";
    } catch (err) {
      this._warn("Send failed; will retry.", err);
      return "retry";
    } finally {
      clearTimeout(timer);
    }
  }

  private async _flushQueue(): Promise<void> {
    for (const event of await this.queue.peekAll()) {
      const result = await this.send(event);
      if (result === "retry") return;
      await this.queue.remove(event.event_id);
    }
  }

  private _warn(message: string, err?: unknown): void {
    if (!this.debug) return;
    if (err === undefined) console.warn(`[XrayRadar] ${message}`);
    else console.warn(`[XrayRadar] ${message}`, err);
  }
}

export function truncatePayload(event: EventPayload): EventPayload {
  const out: EventPayload = { ...event };
  if (out.message && out.message.length > 1000) out.message = out.message.slice(0, 997) + "...";
  if (out.breadcrumbs && out.breadcrumbs.length > 50) out.breadcrumbs = out.breadcrumbs.slice(-50);
  if (out.exception?.values) {
    out.exception = {
      values: out.exception.values.map((v) =>
        v.stacktrace?.frames && v.stacktrace.frames.length > 50
          ? { ...v, stacktrace: { frames: v.stacktrace.frames.slice(-50) } }
          : v
      ),
    };
  }
  return out;
}
