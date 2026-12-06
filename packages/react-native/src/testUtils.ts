import type { EventPayload } from "@xrayradar/core";
import type { StorageAdapter } from "./queue.js";

export function makeEvent(id: string, extra: Partial<EventPayload> = {}): EventPayload {
  return {
    event_id: id,
    timestamp: new Date(0).toISOString(),
    level: "error",
    message: `event ${id}`,
    platform: "react-native",
    sdk: { name: "test", version: "0" },
    contexts: {},
    breadcrumbs: [],
    ...extra,
  };
}

export function memoryStorage(initial: Record<string, string> = {}): StorageAdapter & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: async (k) => data[k] ?? null,
    setItem: async (k, v) => {
      data[k] = v;
    },
    removeItem: async (k) => {
      delete data[k];
    },
  };
}

export const tick = () => new Promise((r) => setTimeout(r, 0));
