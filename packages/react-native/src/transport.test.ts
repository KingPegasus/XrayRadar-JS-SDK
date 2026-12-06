import { describe, expect, it, vi } from "vitest";
import { OfflineQueue } from "./queue.js";
import { ReactNativeTransport, truncatePayload } from "./transport.js";
import { makeEvent } from "./testUtils.js";

function res(status: number): Response {
  return { ok: status >= 200 && status < 300, status } as Response;
}

describe("ReactNativeTransport", () => {
  it("posts to the store endpoint with the token header", async () => {
    const fetchImpl = vi.fn(async () => res(200));
    const t = new ReactNativeTransport("https://xrayradar.com/9", { authToken: "tok", fetchImpl });
    expect(await t.send(makeEvent("a"))).toBe("sent");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://xrayradar.com/api/9/store/");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["X-Xrayradar-Token"]).toBe("tok");
    expect(JSON.parse(init.body as string).event_id).toBe("a");
  });

  it("queues on network errors, 5xx and 429; drops on 4xx", async () => {
    const queue = new OfflineQueue(undefined);
    const statuses = [503, 429, 400];
    const fetchImpl = vi.fn(async () => {
      const s = statuses.shift();
      if (s === undefined) throw new TypeError("Network request failed");
      return res(s);
    });
    const t = new ReactNativeTransport("https://h/1", { queue, fetchImpl });
    await t.sendEvent(makeEvent("5xx"));
    await t.sendEvent(makeEvent("429"));
    await t.sendEvent(makeEvent("4xx"));
    await t.sendEvent(makeEvent("offline"));
    expect((await queue.peekAll()).map((e) => e.event_id)).toEqual(["5xx", "429", "offline"]);
  });

  it("flush sends queued events in order and moves past a server error", async () => {
    const queue = new OfflineQueue(undefined);
    await queue.add(makeEvent("1"));
    await queue.add(makeEvent("2"));
    await queue.add(makeEvent("3"));
    const results = [200, 503];
    const fetchImpl = vi.fn(async () => res(results.shift() ?? 200));
    const t = new ReactNativeTransport("https://h/1", { queue, fetchImpl });
    await t.flush();
    const left = await queue.entries();
    expect(left.map((e) => e.event.event_id)).toEqual(["2"]);
    expect(left[0]?.attempts).toBe(1);
    await t.flush();
    expect(queue.size).toBe(0);
  });

  it("flush stops when offline or rate-limited", async () => {
    const queue = new OfflineQueue(undefined);
    await queue.add(makeEvent("1"));
    await queue.add(makeEvent("2"));
    let mode: "offline" | "429" = "offline";
    const fetchImpl = vi.fn(async () => {
      if (mode === "offline") throw new TypeError("Network request failed");
      return res(429);
    });
    const t = new ReactNativeTransport("https://h/1", { queue, fetchImpl });
    await t.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((await queue.entries()).map((e) => e.attempts)).toEqual([0, 0]);
    mode = "429";
    await t.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect((await queue.entries()).map((e) => e.attempts)).toEqual([1, 0]);
  });

  it("gives up events after maxAttempts server failures or past maxAgeMs", async () => {
    const queue = new OfflineQueue(undefined);
    const fetchImpl = vi.fn(async () => res(500));
    const t = new ReactNativeTransport("https://h/1", { queue, fetchImpl, maxAttempts: 2, maxAgeMs: 1000 });
    await t.sendEvent(makeEvent("bad"));
    expect((await queue.entries())[0]?.attempts).toBe(1);
    await t.flush();
    expect((await queue.entries())[0]?.attempts).toBe(2);
    await t.flush();
    expect(queue.size).toBe(0);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
      const offline = vi.fn(async () => {
        throw new TypeError("Network request failed");
      });
      const t2 = new ReactNativeTransport("https://h/1", { queue, fetchImpl: offline, maxAgeMs: 1000 });
      await t2.sendEvent(makeEvent("old"));
      vi.setSystemTime(new Date("2026-01-01T00:00:05Z"));
      await t2.flush();
      expect(queue.size).toBe(0);
      expect(offline).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("flush never re-sends an event that is still being sent", async () => {
    const queue = new OfflineQueue(undefined);
    let release: (r: Response) => void = () => {};
    const fetchImpl = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        })
    );
    const t = new ReactNativeTransport("https://h/1", { queue, fetchImpl });
    const p = t.persistAndSend(makeEvent("fatal"));
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    await t.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    release(res(200));
    await p;
    expect(queue.size).toBe(0);
  });

  it("persistAndSend keeps the event when sending fails and removes it when it succeeds", async () => {
    const queue = new OfflineQueue(undefined);
    let ok = false;
    const fetchImpl = vi.fn(async () => res(ok ? 200 : 500));
    const t = new ReactNativeTransport("https://h/1", { queue, fetchImpl });
    await t.persistAndSend(makeEvent("fatal"));
    expect(queue.size).toBe(1);
    ok = true;
    await t.persistAndSend(makeEvent("fatal"));
    expect(queue.size).toBe(0);
  });

  it("retries later when there is no fetch", async () => {
    const g = globalThis as { fetch?: unknown };
    const saved = g.fetch;
    g.fetch = undefined;
    try {
      const t = new ReactNativeTransport("https://h/1");
      expect(await t.send(makeEvent("a"))).toBe("offline");
    } finally {
      g.fetch = saved;
    }
  });

  it("aborts after the timeout", async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          })
      );
      const t = new ReactNativeTransport("https://h/1", { fetchImpl: fetchImpl as unknown as typeof fetch, timeout: 50, debug: true });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const p = t.send(makeEvent("slow"));
      await vi.advanceTimersByTimeAsync(60);
      expect(await p).toBe("offline");
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });

  it("trims oversized payloads, keeping the newest frames and breadcrumbs", async () => {
    const frames = Array.from({ length: 80 }, (_, i) => ({ filename: "f", function: `fn${i}`, lineno: i }));
    const crumbs = Array.from({ length: 80 }, (_, i) => ({ timestamp: "t", message: `c${i}`.padEnd(2000, "x") }));
    const event = makeEvent("big", {
      message: "m".repeat(5000),
      breadcrumbs: crumbs,
      exception: { values: [{ type: "Error", value: "x", stacktrace: { frames } }] },
    });
    const out = truncatePayload(event);
    expect(out.message.length).toBe(1000);
    expect(out.breadcrumbs).toHaveLength(50);
    expect(out.exception?.values[0]?.stacktrace?.frames).toHaveLength(50);
    expect(out.exception?.values[0]?.stacktrace?.frames[49]?.function).toBe("fn79");
    // original untouched
    expect(event.exception?.values[0]?.stacktrace?.frames).toHaveLength(80);

    const fetchImpl = vi.fn(async () => res(200));
    await new ReactNativeTransport("https://h/1", { fetchImpl }).send(event);
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.breadcrumbs).toHaveLength(50);
  });
});
