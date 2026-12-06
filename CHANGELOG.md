# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.1] - 2026-12-07

No API or runtime changes.

### Changed

- **Package metadata:** `repository.url` uses the `git+https://` form npm expects, so publishing no longer prints "auto-corrected some errors in your package.json".

### Development

- **Publishing:** new [PUBLISHING.md](PUBLISHING.md) with the release steps, how to add a new package, and how to recover from a failed publish. `CONTRIBUTING.md` points to it, and now lists `@xrayradar/react-native` and Node 26.
- **Publish workflow:** publishes with npm Trusted Publishing only (no `NPM_TOKEN`). The new `scripts/publish.mjs` skips versions already on npm, so a partly failed release can be re-run; keeps going if one package fails; and stops if the release tag does not match `package.json`. The workflow also runs the tests first, and a manual run can be a dry run.

## [1.0.0] - 2026-12-07

### Added

- **@xrayradar/react-native**: new SDK for React Native and Expo (JavaScript errors only; native crashes are not captured yet). Requires React Native 0.72+ and React 18+.
  - Uncaught JS errors through `ErrorUtils`. In release builds, a fatal error is saved before React Native lets the app crash, and sent on the next launch if it could not go out in time.
  - Unhandled promise rejections on Hermes. On Expo web, the window's `error` and `unhandledrejection` events; web events report OS `Web` and runtime `react-native-web`.
  - `ErrorBoundary` and `XrayRadarProvider` for React Native.
  - Device, OS and runtime context (model, manufacturer, OS version, screen size, React Native version, JS engine), shown in the dashboard's Device panel. A `device` option fills in what React Native cannot read, such as the exact iPhone model.
  - Breadcrumbs for console calls, `fetch` requests (query strings removed), foreground/background changes, and screen changes with React Navigation or expo-router (`trackNavigationContainer`).
  - Offline queue: events that could not be sent are retried when the app returns to the foreground and on the next launch. Pass a storage such as AsyncStorage to keep them across restarts. An event is given up after 5 server errors or 7 days, and the saved queue stays under about 1 MB.
  - Stack traces from Hermes and JavaScriptCore. On-device file paths become `app:///<bundle>`, so events carry no local paths and group across installs.
  - An invalid `dsn` turns the SDK off with a warning instead of throwing.
- **Example**: `examples/react-native-expo`, an Expo app that runs each capture path from a button, a deep link (`xrayradar-example://action/<id>`) or, on iOS, a launch argument. It also runs in the browser with `npm run web`.
- **@xrayradar/core**: `DeviceContext`, `OsContext`, `RuntimeContext` and `AppContext` types; `Scope` keeps these contexts.

### Fixed

- **@xrayradar/core**: creating an event no longer crashes where `crypto` is undefined (Hermes, older runtimes); `event_id` falls back to a random UUID v4.
- **@xrayradar/core**: the SDK version sent with events was still `0.1.0`. It now matches the package version, and `scripts/sync-version.mjs` keeps it in step.

### Development

- Dev dependencies updated: Vitest 5.1, ESLint 10.16, typescript-eslint 8.74, `@types/node` 26. TypeScript stays on 6.0 (typescript-eslint does not support TypeScript 7 yet).
- Examples updated: Next.js 16.5, React 19.3, Vite 8.
- CI uses Node 26 (`.nvmrc`). Packages still support Node 20+.
- `npm audit` is clean: `cross-spawn` and `minimatch` patched.

## [0.2.1] - 2026-11-14

No API or runtime changes. Packages still support Node 20+.

### Changed

- **Package metadata:** all packages now list `author` (Rhyme Solutions), `homepage` (the XrayRadar case study) and `bugs` (GitHub issues), so npm shows these links.
- **READMEs:** each package README now notes that XrayRadar is built and maintained by Rhyme Solutions.

### Development

- Dev dependencies updated: Vitest 5, ESLint 10, TypeScript 6, tsup 9, happy-dom 21. Development now uses Node 24 (`.nvmrc`).
- GitHub Actions updated to `actions/checkout` v7 and `actions/setup-node` v7.
- `npm audit` is clean again: `minimatch` inside typescript-eslint is overridden to a patched version.

## [0.2.0] - 2026-02-08

### Added

- **Browser integrations (opt-in via `init({ integrations: ... })`)**
  - Fetch instrumentation: breadcrumbs and optional auto-capture for failing requests.
  - XHR instrumentation: breadcrumbs and optional auto-capture for failing requests.
  - History/navigation instrumentation: `pushState` / `replaceState` / `popstate` breadcrumbs.
  - Console instrumentation: `console.(debug|info|warn|error)` breadcrumbs.
  - Manual exports: `instrumentFetch`, `instrumentXhr`, `instrumentHistory`, `instrumentConsole`.
- **Node middleware helpers**
  - Express: `expressRequestHandler`, `expressErrorHandler`.
  - Koa: `koaMiddleware`.
- **Per-capture context overrides**
  - `captureException(..., { context, breadcrumbs })` and `captureMessage(..., { context, breadcrumbs })` without mutating the global scope.
  - `Scope.clone()` to support request-local scope usage.
- **React package export fix**
  - `@xrayradar/react` now correctly re-exports `parseDsn` at runtime.

### Tests

- Added unit tests for browser integrations, Node middleware helpers, and the new scope clone behavior.

## [0.1.0] - 2025-02-07

### Added

- **@xrayradar/core** – Shared types, scope, breadcrumbs, event builder, and transport interface for the XrayRadar SDK.
- **@xrayradar/node** – Node.js SDK with HTTP transport, `init`, `captureException`, `captureMessage`, and global error handlers.
- **@xrayradar/browser** – Browser SDK with the same API, fetch-based transport, and automatic `window.onerror` / `unhandledrejection` capture.
- **@xrayradar/react** – React integration with `ErrorBoundary`, `XrayRadarProvider`, `useXrayRadar`, and re-exports from the browser package.
- **@xrayradar/nextjs** – Next.js integration with config helper, instrumentation, and server + client setup.
- TypeScript support and type definitions for all packages.
- ESM and CJS build outputs.
- Examples for Node CLI, Vite + React, and Next.js.
- Documentation for Node, browser, React, Next.js, and Remix usage.

### Requirements

- Node.js 20+ for Node/Next.js packages.
- ES2020-capable browsers for browser/React packages.
- React 17+ and Next.js 13+ where applicable.

[0.2.0]: https://github.com/KingPegasus/XrayRadar-JS-SDK/releases/tag/v0.2.0
[0.1.0]: https://github.com/KingPegasus/XrayRadar-JS-SDK/releases/tag/v0.1.0
