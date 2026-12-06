import type { EventPayload } from "@xrayradar/core";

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
 * Events that could not be sent (offline, server error, app about to crash).
 * Always kept in memory; mirrored to `storage` when one is given, so they survive restarts.
 * Oldest events are dropped once `maxSize` is reached.
 */
export class OfflineQueue {
  private _events: EventPayload[] = [];
  private _loaded: Promise<void>;
  private _write: Promise<void> = Promise.resolve();

  constructor(
    private readonly storage: StorageAdapter | undefined,
    private readonly maxSize: number = 30
  ) {
    this._loaded = this._load();
  }

  /** Resolves once events saved by a previous app session have been read. */
  ready(): Promise<void> {
    return this._loaded;
  }

  get size(): number {
    return this._events.length;
  }

  async add(event: EventPayload): Promise<void> {
    await this._loaded;
    this._events = this._events.filter((e) => e.event_id !== event.event_id);
    this._events.push(event);
    if (this._events.length > this.maxSize) {
      this._events = this._events.slice(-this.maxSize);
    }
    await this._persist();
  }

  async remove(eventId: string): Promise<void> {
    await this._loaded;
    const before = this._events.length;
    this._events = this._events.filter((e) => e.event_id !== eventId);
    if (this._events.length !== before) await this._persist();
  }

  async peekAll(): Promise<EventPayload[]> {
    await this._loaded;
    return [...this._events];
  }

  private async _load(): Promise<void> {
    if (!this.storage) return;
    try {
      const raw = await this.storage.getItem(QUEUE_STORAGE_KEY);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const saved = parsed.filter(isEventLike);
        // Keep anything queued in memory before loading finished.
        const ids = new Set(this._events.map((e) => e.event_id));
        this._events = [...saved.filter((e) => !ids.has(e.event_id)), ...this._events].slice(-this.maxSize);
      }
    } catch {
      // Corrupt or unreadable storage: start empty.
    }
  }

  private _persist(): Promise<void> {
    const storage = this.storage;
    if (!storage) return Promise.resolve();
    const snapshot = this._events.length ? JSON.stringify(this._events) : null;
    // Serialise writes so an older snapshot never lands after a newer one.
    this._write = this._write
      .then(async () => {
        if (snapshot === null && storage.removeItem) await storage.removeItem(QUEUE_STORAGE_KEY);
        else await storage.setItem(QUEUE_STORAGE_KEY, snapshot ?? "[]");
      })
      .catch(() => {
        // Storage failures must never break the app.
      });
    return this._write;
  }
}

function isEventLike(v: unknown): v is EventPayload {
  return typeof v === "object" && v !== null && typeof (v as { event_id?: unknown }).event_id === "string";
}
