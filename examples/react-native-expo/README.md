# XrayRadar React Native example (Expo)

An Expo app with one button per capture path in `@xrayradar/react-native`: a handled exception, a message, breadcrumbs with a failing fetch, an unhandled promise rejection, a render crash caught by `ErrorBoundary`, an uncaught error, and navigation between two screens.

It uses the SDK from this repo's `packages/` folder (`file:` dependencies plus `metro.config.js`). An app that installs the SDK from npm needs neither.

## Setup

1. Build the SDK packages once, from the repo root:

   ```bash
   npm install
   npm run build
   ```

2. Install the app's dependencies:

   ```bash
   cd examples/react-native-expo
   npm install
   ```

3. Create `.env.local` (git-ignored) with your DSN and token. The Android emulator reaches your computer's `localhost` at `10.0.2.2`:

   ```bash
   EXPO_PUBLIC_XRAYRADAR_DSN=http://10.0.2.2:8001/your_project_id
   EXPO_PUBLIC_XRAYRADAR_AUTH_TOKEN=your_token_here
   ```

## Run

The app needs a native build (`expo run`), not Expo Go, because it uses `expo-dev-client`:

```bash
npm run android            # debug build + Metro (red box on errors)
npm run android:release    # release build: Hermes bytecode, fatal errors crash the app
npm run ios                # macOS only
npm run web                # Expo web in the browser (no native build)
```

On web, the server must allow cross-origin requests from the page, and the DSN must use a host the browser can reach (`localhost`, not the emulator's `10.0.2.2`). Unsent events are kept in `localStorage`.

After changing the SDK, run `npm run build` at the repo root. For a release build, also delete `android/app/build/generated/assets` first: Gradle does not see changes outside the app folder and would reuse the old JS bundle.

Use the **release** build to try the crash path. Tap **Throw uncaught error**: the app saves the event, then crashes. If the send did not finish in time, the event goes out on the next launch. Events show up in your XrayRadar project with device, OS and React Native details, breadcrumbs, and a `screen` tag.

## Drive it from the command line

Every button can also be triggered without tapping, which is how the SDK was tested on emulators and simulators:

```bash
# Android: deep link (no confirmation prompt)
adb shell am start -a android.intent.action.VIEW -d "xrayradar-example://action/capture-exception"

# iOS simulator: launch arguments run actions in order (deep links from simctl ask "Open in…?" first)
xcrun simctl launch booted com.xrayradar.example.reactnative -xrayradarActions capture-exception,render-crash,details,throw
```

Action ids: `capture-exception`, `capture-message`, `breadcrumb`, `unhandled-rejection`, `render-crash`, `throw`, `flush`, `details`.

`app.json` turns on `usesCleartextTraffic` so release builds can reach a local server over plain HTTP. A real app sending to `https://xrayradar.com` does not need it.
