import type { EventPayload } from "@xrayradar/core";
import { STORE_LIMITS, truncatePayload } from "./payload.js";

/**
 * Key/value storage used to keep unsent events across app restarts.
 * `@react-native-async-storage/async-storage` matches this shape, as do
 * MMKV or expo-secure-store wrappers.
 */
export interface StorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

export const QUEUE_STORAGE_KEY = "@xrayradar/pending-events";

/**
 * Most characters of JSON kept in storage. Android's AsyncStorage cannot read back
 * a value over about 2 MB, so the queue stays well under that.
 */
export const MAX_STORED_CHARS = 1_000_000;

export interface QueuedEvent {
  event: EventPayload;
  /** Delivery attempts that reached the server and failed (5xx / 429). */
  attempts: number;
  /** When the event was first queued (ms since epoch). */
  queuedAt: number;
}

export interface OfflineQueueOptions {
  maxSize?: number;
  maxStoredChars?: number;
}

// One write chain per storage object, shared by every queue that uses it, so a queue
// left over from an earlier init() can never land an older snapshot after a newer one.
const writeChains = new WeakMap<object, Promise<void>>();
const NO_STORAGE = {};

/**
 * Events that could not be sent (offline, server error, app about to crash).
 * Always kept in memory; mirrored to `storage` when one is given, so they survive restarts.
 * Oldest events are dropped once `maxSize` events or `maxStoredChars` of JSON are reached.
 */
export class OfflineQueue {
  private _items: QueuedEvent[] = [];
  private _loaded: Promise<void>;
  private _closed = false;
  private readonly maxSize: number;
  private readonly maxStoredChars: number;

  constructor(
    private readonly storage: StorageAdapter | undefined,
    options: OfflineQueueOptions | number = {}
  ) {
    const opts = typeof options === "number" ? { maxSize: options } : options;
    this.maxSize = opts.maxSize ?? 30;
    this.maxStoredChars = opts.maxStoredChars ?? MAX_STORED_CHARS;
    // Read only after earlier queues on this storage have finished writing.
    this._loaded = this._chain().then(() => this._load());
  }

  /** Resolves once events saved by a previous app session have been read. */
  ready(): Promise<void> {
    return this._loaded;
  }

  get size(): number {
    return this._items.length;
  }

  /** Stop reading and writing storage. Used when the client that owns the queue is closed. */
  close(): void {
    this._closed = true;
  }

  async add(event: EventPayload): Promise<void> {
    await this._loaded;
    if (this._closed) return;
    const existing = this._items.find((i) => i.event.event_id === event.event_id);
    this._items = this._items.filter((i) => i.event.event_id !== event.event_id);
    this._items.push({
      event: truncatePayload(event, STORE_LIMITS),
      attempts: existing?.attempts ?? 0,
      queuedAt: existing?.queuedAt ?? Date.now(),
    });
    await this._persist();
  }

  async remove(eventId: string): Promise<void> {
    await this._loaded;
    if (this._closed) return;
    const before = this._items.length;
    this._items = this._items.filter((i) => i.event.event_id !== eventId);
    if (this._items.length !== before) await this._persist();
  }

  /** Count a failed delivery attempt for a queued event. */
  async recordAttempt(eventId: string): Promise<void> {
    await this._loaded;
    if (this._closed) return;
    const item = this._items.find((i) => i.event.event_id === eventId);
    if (!item) return;
    item.attempts += 1;
    await this._persist();
  }

  async entries(): Promise<QueuedEvent[]> {
    await this._loaded;
    return this._items.map((i) => ({ ...i }));
  }

  async peekAll(): Promise<EventPayload[]> {
    return (await this.entries()).map((i) => i.event);
  }

  private async _load(): Promise<void> {
    if (!this.storage) return;
    try {
      const raw = await this.storage.getItem(QUEUE_STORAGE_KEY);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) this._items = parsed.flatMap(toQueued).slice(-this.maxSize);
    } catch {
      // Corrupt or unreadable storage: start empty.
    }
  }

  private _chain(): Promise<void> {
    return writeChains.get(this.storage ?? NO_STORAGE) ?? Promise.resolve();
  }

  private _persist(): Promise<void> {
    this._enforceLimits();
    const storage = this.storage;
    if (!storage) return Promise.resolve();
    const snapshot = this._items.length ? JSON.stringify(this._items) : null;
    const next = this._chain()
      .then(async () => {
        if (snapshot === null && storage.removeItem) await storage.removeItem(QUEUE_STORAGE_KEY);
        else await storage.setItem(QUEUE_STORAGE_KEY, snapshot ?? "[]");
      })
      .catch(() => {
        // Storage failures must never break the app.
      });
    writeChains.set(storage, next);
    return next;
  }

  private _enforceLimits(): void {
    if (this._items.length > this.maxSize) this._items = this._items.slice(-this.maxSize);
    // Drop the oldest events until the saved JSON fits, but always keep the newest one.
    while (this._items.length > 1 && JSON.stringify(this._items).length > this.maxStoredChars) {
      this._items = this._items.slice(1);
    }
  }
}

function toQueued(v: unknown): QueuedEvent[] {
  if (typeof v !== "object" || v === null) return [];
  const item = v as Partial<QueuedEvent>;
  if (typeof item.event?.event_id !== "string") return [];
  return [{ event: item.event, attempts: Number(item.attempts) || 0, queuedAt: Number(item.queuedAt) || Date.now() }];
}
