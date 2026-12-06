import { describe, expect, it } from "vitest";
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
    expect(JSON.parse(storage.data[QUEUE_STORAGE_KEY]!)).toHaveLength(1);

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

  it("writes an empty list when storage has no removeItem", async () => {
    const storage = memoryStorage();
    const q = new OfflineQueue({ getItem: storage.getItem, setItem: storage.setItem });
    await q.add(makeEvent("a"));
    await q.remove("a");
    expect(storage.data[QUEUE_STORAGE_KEY]).toBe("[]");
  });
});
