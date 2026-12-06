/**
 * Test double for `react-native` (aliased in vitest.config.mts).
 * Tests mutate `Platform`, `AppState` etc. through the exported objects.
 */
type Listener = (state: string) => void;

const appStateListeners = new Set<Listener>();

export const Platform = {
  OS: "android" as string,
  Version: 34 as number | string,
  constants: {
    reactNativeVersion: { major: 0, minor: 82, patch: 1, prerelease: null },
    Brand: "google",
    Manufacturer: "Google",
    Model: "Pixel 9",
    Release: "15",
  } as Record<string, unknown>,
};

export const Dimensions = {
  get: (_dim: "window" | "screen") => ({ width: 412, height: 915, scale: 2.625, fontScale: 1 }),
};

export const AppState = {
  currentState: "active",
  addEventListener(_type: "change", listener: Listener) {
    appStateListeners.add(listener);
    return { remove: () => appStateListeners.delete(listener) };
  },
};

/** Test helper: fire an AppState change. */
export function __emitAppState(state: string): void {
  AppState.currentState = state;
  for (const l of [...appStateListeners]) l(state);
}

/** Test helper: number of registered AppState listeners. */
export function __appStateListenerCount(): number {
  return appStateListeners.size;
}

export const View = "View";
export const Text = "Text";
export const Pressable = "Pressable";
