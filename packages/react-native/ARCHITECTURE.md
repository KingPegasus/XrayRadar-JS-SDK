# @xrayradar/react-native — Architecture

## Purpose

`@xrayradar/react-native` reports JavaScript errors from React Native and Expo apps. It builds on `@xrayradar/core` (events, scope, breadcrumbs) and adds what a mobile JS runtime needs. It has no native code, so it works in Expo managed apps.

It does not depend on `@xrayradar/browser`. React Native has no `window` error events, and its `URL` and `Blob` are incomplete, so the browser client and transport do not fit.

## Key modules

- `src/client.ts`: `ReactNativeClient`, `init()` and the global API. Builds events with the core builder, then sets `platform: "react-native"`, its own SDK name and version, React Native stack frames, and device/os/runtime/app contexts.
- `src/handlers.ts`
  - `installGlobalErrorHandler`: wraps `ErrorUtils.setGlobalHandler` and chains to the previous handler (red box in dev, crash in release). For fatal errors in release builds, the previous handler runs only after the event is saved, or after `fatalTimeoutMs`.
  - `installRejectionTracker`: `HermesInternal.enablePromiseRejectionTracker`. In dev it also logs the rejection, because it replaces React Native's own dev warning.
  - While a fatal error is being saved, later errors wait for that save too, so React Native's handler never crashes the app before it settles.
  - `installWebHandlers`: React Native Web has no `ErrorUtils` or Hermes, so the client listens to the window's `error` and `unhandledrejection` events there.
- `src/transport.ts`: `ReactNativeTransport`. Sends with `fetch` (keeping the `fetch` from before instrumentation). Network errors, timeouts, 429 and 5xx go to the offline queue; other 4xx are dropped. `persistAndSend` saves first, then sends; it is used for fatal errors. Events being sent are tracked, so a flush never sends one twice at once.
  - Flush goes oldest first. A 5xx counts an attempt and moves on to the next event; offline or 429 stops the flush. An event is given up after `maxAttempts` (5) server failures or `maxAgeMs` (7 days).
- `src/queue.ts`: `OfflineQueue`. Kept in memory, and mirrored to a `StorageAdapter` (AsyncStorage etc.) under `@xrayradar/pending-events` as `{ event, attempts, queuedAt }` items. Events are trimmed before they are stored (`src/payload.ts`); the oldest are dropped past `maxQueueSize` or once the JSON passes 1,000,000 characters.
  - Writes to one storage are chained across every queue that uses it, so a queue left over from an earlier `init()` never lands an older snapshot after a newer one. `close()` stops a queue writing.
- `src/stack.ts`: parses Hermes (`address at index.android.bundle:1:2`, Metro URLs, `native`) and JavaScriptCore (`fn@file:1:2`) stacks. Removes the Metro query string and origin from `filename`; `abs_path` keeps the original.
- `src/device.ts`: contexts read from `Platform.constants` and `Dimensions`, with the same keys as the Android SDK and the dashboard (`device.model`, `os.name/version`, `runtime.name/version`, `screen_width/height`).
- `src/integrations.ts`: console, fetch and AppState breadcrumbs. The AppState listener is always installed, because returning to the foreground flushes the queue even when its breadcrumbs are off. Uninstalling console or fetch only restores the original if nothing wrapped it since.
- `src/navigation.ts`: `trackNavigation` for a React Navigation / expo-router container ref (typed structurally, with no dependency on those packages).
- `src/ErrorBoundary.tsx`, `src/provider.tsx`: the React Native versions of the React package's boundary (`View`/`Text` fallback) and provider.
- `src/dsn.ts`: regex DSN parser (no `URL`). An invalid DSN disables the client with a warning instead of throwing.

## Data flow

1. `init()` creates the client, installs the handlers and integrations, then flushes events queued by an earlier session.
2. An error becomes an event (core builder, then React Native decoration), passes `beforeSend`, and goes to the transport.
3. A send that fails is queued, then retried on flush (foreground, next launch, or `flush()`).
4. Fatal: the event is queued (persisted) first, then sent. The app is allowed to crash once that settles or `fatalTimeoutMs` passes.

## Testing

`vitest.config.mts` aliases `react-native` to `test/react-native-mock.ts`, because React Native's Flow source cannot run in Node. For type-checking the package, `tsconfig.json` maps `react-native` to `test/react-native-types.d.ts`. `react-native` stays external in the build, so apps use their real types.

`examples/react-native-expo` is an Expo app for trying every capture path on a device or emulator.
