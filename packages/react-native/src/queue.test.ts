import { describe, expect, it } from "vitest";
import type { StorageAdapter } from "./queue.js";
import { OfflineQueue, QUEUE_STORAGE_KEY } from "./queue.js";
import { makeEvent, memoryStorage } from "./testUtils.js";

describe("OfflineQueue", () => {
  it("keeps events in memory without storage", async () => {
    const q = new OfflineQueue(undefined);
    await q.add(makeEvent("a"));
    await q.add(makeEvent("b"));
    expect((await q.peekAll()).map((e) => e.event_id)).toEqual(["a", "b"]);
    await q.remove("a");
    expect(q.size).toBe(1);
  });

  it("persists to storage and reloads in a new session", async () => {
    const storage = memoryStorage();
    const q1 = new OfflineQueue(storage);
    await q1.add(makeEvent("crash"));
    const saved = JSON.parse(storage.data[QUEUE_STORAGE_KEY]!);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ event: { event_id: "crash" }, attempts: 0, queuedAt: expect.any(Number) });

    const q2 = new OfflineQueue(storage);
    expect((await q2.peekAll()).map((e) => e.event_id)).toEqual(["crash"]);
    await q2.remove("crash");
    expect(storage.data[QUEUE_STORAGE_KEY]).toBeUndefined();
  });

  it("drops the oldest events past maxSize and de-duplicates by id", async () => {
    const q = new OfflineQueue(undefined, 2);
    await q.add(makeEvent("1"));
    await q.add(makeEvent("2"));
    await q.add(makeEvent("2"));
    await q.add(makeEvent("3"));
    expect((await q.peekAll()).map((e) => e.event_id)).toEqual(["2", "3"]);
  });

  it("ignores corrupt storage and storage failures", async () => {
    const q = new OfflineQueue(memoryStorage({ [QUEUE_STORAGE_KEY]: "{not json" }));
    expect(await q.peekAll()).toEqual([]);

    const failing = {
      getItem: async () => {
        throw new Error("read");
      },
      setItem: async () => {
        throw new Error("write");
      },
    };
    const q2 = new OfflineQueue(failing);
    await expect(q2.add(makeEvent("x"))).resolves.toBeUndefined();
    expect(q2.size).toBe(1);
  });

  it("keeps the saved JSON under maxStoredChars, dropping the oldest events", async () => {
    const storage = memoryStorage();
    const q = new OfflineQueue(storage, { maxStoredChars: 1500 });
    for (const id of ["1", "2", "3", "4"]) await q.add(makeEvent(id, { message: "x".repeat(400) }));
    expect(storage.data[QUEUE_STORAGE_KEY]!.length).toBeLessThanOrEqual(1500);
    const ids = (await q.peekAll()).map((e) => e.event_id);
    expect(ids[ids.length - 1]).toBe("4");
    expect(ids).not.toContain("1");
  });

  it("trims events it stores and skips entries in an unknown format", async () => {
    const storage = memoryStorage({ [QUEUE_STORAGE_KEY]: JSON.stringify([{ event_id: "legacy" }, null, { event: {} }]) });
    const q = new OfflineQueue(storage);
    expect(await q.peekAll()).toEqual([]);
    const crumbs = Array.from({ length: 60 }, (_, i) => ({ timestamp: "t", message: `c${i}` }));
    await q.add(makeEvent("big", { breadcrumbs: crumbs }));
    expect((await q.peekAll())[0]?.breadcrumbs).toHaveLength(30);
  });

  it("stops writing after close", async () => {
    const storage = memoryStorage();
    const q = new OfflineQueue(storage);
    await q.add(makeEvent("a"));
    q.close();
    await q.add(makeEvent("b"));
    await q.remove("a");
    await q.recordAttempt("a");
    const saved = JSON.parse(storage.data[QUEUE_STORAGE_KEY]!);
    expect(saved.map((i: { event: { event_id: string } }) => i.event.event_id)).toEqual(["a"]);
    expect(saved[0].attempts).toBe(0);
  });

  it("a new queue on the same storage reads only after earlier writes land", async () => {
    const data: Record<string, string> = {};
    let releaseWrite: () => void = () => {};
    const slow: StorageAdapter = {
      getItem: async (k) => data[k] ?? null,
      setItem: (k, v) =>
        new Promise<void>((resolve) => {
          releaseWrite = () => {
            data[k] = v;
            resolve();
          };
        }),
    };
    const q1 = new OfflineQueue(slow);
    await q1.ready();
    const added = q1.add(makeEvent("first"));
    await Promise.resolve();
    await Promise.resolve();
    const q2 = new OfflineQueue(slow);
    releaseWrite();
    await added;
    expect((await q2.peekAll()).map((e) => e.event_id)).toEqual(["first"]);
  });

  it("writes an empty list when storage has no removeItem", async () => {
    const storage = memoryStorage();
    const q = new OfflineQueue({ getItem: storage.getItem, setItem: storage.setItem });
    await q.add(makeEvent("a"));
    await q.remove("a");
    expect(storage.data[QUEUE_STORAGE_KEY]).toBe("[]");
  });
});
