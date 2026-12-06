# @xrayradar/react-native

[![npm](https://img.shields.io/npm/v/%40xrayradar%2Freact-native?style=flat-square)](https://www.npmjs.com/package/@xrayradar/react-native)
![React Native](https://img.shields.io/badge/react--native-%3E%3D0.72-brightgreen?style=flat-square)

XrayRadar SDK for **React Native** and **Expo**. It reports JavaScript errors from iOS and Android apps to [XrayRadar](https://xrayradar.com).

It is plain JavaScript with no native module, so it works in Expo managed apps, Expo dev builds and bare React Native.

## What it captures

- **Uncaught JS errors**, through React Native's `ErrorUtils`. For a fatal error in a release build, the event is saved before React Native lets the app crash, then sent on the next launch if it could not go out in time.
- **Unhandled promise rejections**, on Hermes (the default engine since React Native 0.70).
- **Render errors**, with `ErrorBoundary`.
- **Device context**: model (Android; on iOS only "iPhone"/"iPad" unless you pass `device`), manufacturer, OS and version, screen size, React Native version and JS engine. The XrayRadar dashboard shows these in the event's Device panel.
- **Breadcrumbs**: console calls, `fetch` requests (query strings removed), the app moving between foreground and background, and screen changes when you connect React Navigation or expo-router.
- **Offline queue**: events that cannot be sent (no network, server error, rate limit) are retried when the app comes back to the foreground and on the next launch. To keep them across restarts, pass a storage such as AsyncStorage. An event is given up after 5 server errors or 7 days, and the saved queue stays under about 1 MB (Android's AsyncStorage cannot read back a value over about 2 MB).
- **Expo web**: on React Native Web, uncaught errors and unhandled rejections come from the window's `error` and `unhandledrejection` events.

## Install

```bash
npm install @xrayradar/react-native
# Optional, to keep unsent events across restarts:
npx expo install @react-native-async-storage/async-storage
```

## Quick start

Call `init` once, as early as possible (for example at the top of `App.tsx` or your root `_layout.tsx`), and wrap your app in `ErrorBoundary`:

```tsx
import AsyncStorage from "@react-native-async-storage/async-storage";
import { init, ErrorBoundary } from "@xrayradar/react-native";

init({
  dsn: "https://xrayradar.com/your_project_id",
  authToken: "your-token",
  release: "com.example.app@1.4.0",
  dist: "42", // build number
  storage: AsyncStorage,
});

export default function App() {
  return (
    <ErrorBoundary>
      <RootNavigator />
    </ErrorBoundary>
  );
}
```

With Expo, keep the DSN and token in `.env` as `EXPO_PUBLIC_XRAYRADAR_DSN` and `EXPO_PUBLIC_XRAYRADAR_AUTH_TOKEN`, then read them with `process.env.EXPO_PUBLIC_…`. `expo-application` gives you `release`, `dist` and the `app` context:

```ts
import * as Application from "expo-application";

init({
  dsn: process.env.EXPO_PUBLIC_XRAYRADAR_DSN,
  authToken: process.env.EXPO_PUBLIC_XRAYRADAR_AUTH_TOKEN,
  release: `${Application.applicationId}@${Application.nativeApplicationVersion}`,
  dist: Application.nativeBuildVersion ?? undefined,
  app: {
    name: Application.applicationName ?? undefined,
    version: Application.nativeApplicationVersion ?? undefined,
    build: Application.nativeBuildVersion ?? undefined,
    bundle_id: Application.applicationId ?? undefined,
  },
});
```

## Screen tracking

Each screen change adds a `navigation` breadcrumb and updates a `screen` tag.

**React Navigation:**

```tsx
import { NavigationContainer, createNavigationContainerRef } from "@react-navigation/native";
import { trackNavigationContainer } from "@xrayradar/react-native";

const navigationRef = createNavigationContainerRef();

<NavigationContainer ref={navigationRef} onReady={() => trackNavigationContainer(navigationRef)}>
  …
</NavigationContainer>;
```

**expo-router** (in `app/_layout.tsx`):

```tsx
import { useNavigationContainerRef } from "expo-router";
import { useEffect } from "react";
import { trackNavigationContainer } from "@xrayradar/react-native";

export default function RootLayout() {
  const ref = useNavigationContainerRef();
  useEffect(() => trackNavigationContainer(ref), [ref]);
  …
}
```

## Manual capture and context

```ts
import { captureException, captureMessage, addBreadcrumb, setUser, setTag, setExtra, flush } from "@xrayradar/react-native";

try {
  await checkout();
} catch (e) {
  captureException(e, { context: { tags: { flow: "checkout" } } }); // any thrown value, not only Error
}

captureMessage("Payment sheet dismissed", { level: "info" });
addBreadcrumb("Tapped Pay", { category: "ui", type: "ui" });
setUser({ id: "42", username: "sam" });
setTag("plan", "pro");
setExtra("cartSize", 3);
await flush(); // retry queued events now
```

`useXrayRadar()` returns the client inside components; `XrayRadarProvider` lets you pass a specific client.

## Options

| Option | Default | Description |
|--------|---------|-------------|
| `dsn` | — | `https://xrayradar.com/<project_id>`. Without a `dsn`, `transport` or `debug`, the SDK does nothing. |
| `authToken` | — | Project API token, sent as `X-Xrayradar-Token`. |
| `environment` | `development` in dev, `production` in release | |
| `release`, `dist` | — | App version and build number. `dist` is sent as a tag. |
| `app` | — | `{ name, version, build, bundle_id }`, shown with each event. |
| `device` | — | Extra device details merged over what React Native reports. On iOS React Native only knows "iPhone"/"iPad"; pass `{ model: Device.modelName }` from `expo-device` for the exact model. |
| `storage` | memory only | `getItem`/`setItem`/`removeItem` store (AsyncStorage, MMKV wrapper…) for unsent events. |
| `maxQueueSize` | `30` | Most events kept for retry; oldest are dropped first. |
| `captureGlobalErrors` | `true` | Report uncaught errors via `ErrorUtils`. |
| `captureUnhandledRejections` | `true` | Report unhandled promise rejections (Hermes). |
| `fatalTimeoutMs` | `2000` | How long a fatal error may wait to be saved and sent before the app crashes. |
| `integrations` | all on | `{ console, fetch, appState }`. `fetch` also takes `{ captureErrors, captureStatusCodes }` to report failing requests. `false` turns all off. |
| `sampleRate` | `1` | Share of events to send (0–1). |
| `maxBreadcrumbs` | `100` | |
| `beforeSend(event)` | — | Change or drop (`return null`) an event before it is sent. Can be async. |
| `timeout` | `10000` | Request timeout in ms. |
| `transport` | HTTP | Custom transport (for tests). |
| `debug` | `false` | Log what the SDK sends and why a send failed. |

## Limits (for now)

- **Native crashes** (Java/Kotlin, Objective-C/Swift, NDK) are not captured. Only JavaScript errors are. Native crash capture is planned on top of the [Android SDK](https://github.com/KingPegasus/XrayRadar-Android-SDK) and a future iOS SDK.
- **Release stack traces point into the JS bundle** (`index.android.bundle:1:345678`). XrayRadar does not apply source maps yet, so they show bundle line and column, not your source files. Debug builds show readable Metro paths.
- **Unhandled promise rejections** are only reported on Hermes (and on Expo web). On JavaScriptCore, catch them yourself or use `captureException`.
- **Duplicates are possible after a fatal crash**: if the crash event reached the server but the app died before it could mark it sent, it is sent again on the next launch with the same `event_id`.
- An invalid `dsn` does not throw: the SDK logs `[XrayRadar] Disabled: …` and captures nothing.

Requires **React Native 0.72+** and **React 18+**. Full docs: [XrayRadar-JS-SDK](https://github.com/KingPegasus/XrayRadar-JS-SDK#readme).

---

XrayRadar is built and maintained by [Rhyme Solutions](https://rhymesolutions.com). Read the [XrayRadar case study](https://rhymesolutions.com/work/xrayradar).
