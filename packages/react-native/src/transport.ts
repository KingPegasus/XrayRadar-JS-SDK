import type { EventPayload, Transport } from "@xrayradar/core";
import { parseDsn } from "./dsn.js";
import { truncatePayload } from "./payload.js";
import { OfflineQueue } from "./queue.js";
import { SDK_VERSION } from "./version.js";

export { truncatePayload } from "./payload.js";

/** Rough limit, in characters of JSON, before the payload is trimmed. */
const MAX_PAYLOAD_CHARS = 100 * 1024;

/**
 * - `sent`: delivered.
 * - `dropped`: rejected for good (4xx other than 429); retrying will not help.
 * - `retry`: the server failed (5xx); try again later.
 * - `throttled`: the server rate-limited us (429); stop sending for now.
 * - `offline`: the request never got an answer (no network, timeout, no fetch).
 */
export type SendResult = "sent" | "dropped" | "retry" | "throttled" | "offline";

export interface ReactNativeTransportOptions {
  authToken?: string;
  timeout?: number;
  queue?: OfflineQueue;
  debug?: boolean;
  /** Defaults to the global `fetch` as it is when the transport is created (before breadcrumb instrumentation). */
  fetchImpl?: typeof fetch;
  /** Server failures (5xx / 429) after which a queued event is given up. Default: 5 */
  maxAttempts?: number;
  /** Queued events older than this are given up, in ms. Default: 7 days */
  maxAgeMs?: number;
}

const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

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
  private readonly maxAttempts: number;
  private readonly maxAgeMs: number;
  /** Events being sent right now, so a flush never sends the same event a second time. */
  private readonly _inFlight = new Set<string>();
  private _flushing: Promise<void> | null = null;

  constructor(dsn: string, options: ReactNativeTransportOptions = {}) {
    const { serverUrl, projectId } = parseDsn(dsn);
    this.url = `${serverUrl}/api/${projectId}/store/`;
    this.authToken = options.authToken ?? "";
    this.timeout = options.timeout ?? 10_000;
    this.debug = options.debug ?? false;
    this.queue = options.queue ?? new OfflineQueue(undefined);
    this.maxAttempts = options.maxAttempts ?? 5;
    this.maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
    const g = globalThis as unknown as { fetch?: typeof fetch };
    this.fetchImpl = options.fetchImpl ?? (typeof g.fetch === "function" ? g.fetch.bind(globalThis) : undefined);
  }

  /** Send now; queue for retry if delivery fails for a reason that may pass. */
  async sendEvent(event: EventPayload): Promise<void> {
    const result = await this._sendTracked(event);
    if (isRetryable(result)) {
      await this.queue.add(event);
      if (result === "retry" || result === "throttled") await this.queue.recordAttempt(event.event_id);
    }
  }

  /** Save first, then try to send. Used for fatal errors, when the app may die mid-request. */
  async persistAndSend(event: EventPayload): Promise<void> {
    this._inFlight.add(event.event_id);
    try {
      await this.queue.add(event);
      const result = await this.send(event);
      if (!isRetryable(result)) await this.queue.remove(event.event_id);
      else if (result !== "offline") await this.queue.recordAttempt(event.event_id);
    } finally {
      this._inFlight.delete(event.event_id);
    }
  }

  /**
   * Retry queued events, oldest first. Gives up events that failed `maxAttempts` times
   * or are older than `maxAgeMs`; stops early only when offline or rate-limited.
   */
  flush(): Promise<void> {
    if (!this._flushing) {
      this._flushing = this._flushQueue().finally(() => {
        this._flushing = null;
      });
    }
    return this._flushing;
  }

  async send(event: EventPayload): Promise<SendResult> {
    if (!this.fetchImpl) return "offline";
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
      if (res.status === 429) {
        this._warn("Rate limited (429); will retry later.");
        return "throttled";
      }
      if (res.status >= 500) {
        this._warn(`Send failed (${res.status}); will retry.`);
        return "retry";
      }
      // 4xx: bad token, unknown project, invalid payload. Retrying will not help.
      this._warn(`Event rejected (${res.status}); dropped.`);
      return "dropped";
    } catch (err) {
      this._warn("Send failed; will retry.", err);
      return "offline";
    } finally {
      clearTimeout(timer);
    }
  }

  private async _sendTracked(event: EventPayload): Promise<SendResult> {
    this._inFlight.add(event.event_id);
    try {
      return await this.send(event);
    } finally {
      this._inFlight.delete(event.event_id);
    }
  }

  private async _flushQueue(): Promise<void> {
    const now = Date.now();
    for (const item of await this.queue.entries()) {
      const id = item.event.event_id;
      if (this._inFlight.has(id)) continue;
      if (item.attempts >= this.maxAttempts || now - item.queuedAt > this.maxAgeMs) {
        this._warn(`Giving up event ${id} after ${item.attempts} attempts.`);
        await this.queue.remove(id);
        continue;
      }
      const result = await this._sendTracked(item.event);
      if (result === "sent" || result === "dropped") {
        await this.queue.remove(id);
      } else if (result === "retry") {
        // A server error for this event: count it and move on to the next one.
        await this.queue.recordAttempt(id);
      } else {
        // Offline or rate-limited: the rest would fail the same way.
        if (result === "throttled") await this.queue.recordAttempt(id);
        return;
      }
    }
  }

  private _warn(message: string, err?: unknown): void {
    if (!this.debug) return;
    if (err === undefined) console.warn(`[XrayRadar] ${message}`);
    else console.warn(`[XrayRadar] ${message}`, err);
  }
}

function isRetryable(result: SendResult): boolean {
  return result === "retry" || result === "throttled" || result === "offline";
}
