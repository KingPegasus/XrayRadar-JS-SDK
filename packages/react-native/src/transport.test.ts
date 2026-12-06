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

  it("flush sends queued events in order and stops at the first failure", async () => {
    const queue = new OfflineQueue(undefined);
    await queue.add(makeEvent("1"));
    await queue.add(makeEvent("2"));
    await queue.add(makeEvent("3"));
    const results = [200, 503];
    const fetchImpl = vi.fn(async () => res(results.shift() ?? 200));
    const t = new ReactNativeTransport("https://h/1", { queue, fetchImpl });
    await t.flush();
    expect((await queue.peekAll()).map((e) => e.event_id)).toEqual(["2", "3"]);
    await t.flush();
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
      expect(await t.send(makeEvent("a"))).toBe("retry");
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
      expect(await p).toBe("retry");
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
    expect(out.exception?.values[0]?.stacktrace?.frames.at(-1)?.function).toBe("fn79");
    // original untouched
    expect(event.exception?.values[0]?.stacktrace?.frames).toHaveLength(80);

    const fetchImpl = vi.fn(async () => res(200));
    await new ReactNativeTransport("https://h/1", { fetchImpl }).send(event);
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.breadcrumbs).toHaveLength(50);
  });
});
