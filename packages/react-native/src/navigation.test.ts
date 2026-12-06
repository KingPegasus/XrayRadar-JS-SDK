import { describe, expect, it, vi } from "vitest";
import { trackNavigation, type NavigationContainerRefLike } from "./navigation.js";

function fakeRef(initial?: string, ready = true) {
  let route = initial;
  const listeners = new Set<() => void>();
  const ref: NavigationContainerRefLike & { go(name: string): void } = {
    addListener: (_t, cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getCurrentRoute: () => (route ? { name: route } : undefined),
    isReady: () => ready,
    go(name: string) {
      route = name;
      for (const l of listeners) l();
    },
  };
  return ref;
}

describe("trackNavigation", () => {
  it("records screen changes and keeps a screen tag", () => {
    const client = { addBreadcrumb: vi.fn(), setTag: vi.fn() };
    const ref = fakeRef("Home");
    const off = trackNavigation(client, ref);
    ref.go("Home");
    ref.go("Profile");
    expect(client.addBreadcrumb).toHaveBeenNthCalledWith(1, "Home", expect.objectContaining({ data: { to: "Home" } }));
    expect(client.addBreadcrumb).toHaveBeenNthCalledWith(2, "Home → Profile", expect.objectContaining({ type: "navigation", data: { from: "Home", to: "Profile" } }));
    expect(client.setTag).toHaveBeenLastCalledWith("screen", "Profile");
    off();
    ref.go("Settings");
    expect(client.addBreadcrumb).toHaveBeenCalledTimes(2);
  });

  it("waits for the container when it is not ready and tolerates getCurrentRoute throwing", () => {
    const client = { addBreadcrumb: vi.fn(), setTag: vi.fn() };
    trackNavigation(client, fakeRef("Home", false));
    expect(client.addBreadcrumb).not.toHaveBeenCalled();

    const throwing: NavigationContainerRefLike = {
      addListener: () => () => {},
      getCurrentRoute: () => {
        throw new Error("not mounted");
      },
    };
    expect(() => trackNavigation(client, throwing)).not.toThrow();
  });
});
