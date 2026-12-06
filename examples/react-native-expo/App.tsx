import { useEffect, useRef, useState } from "react";
import { Linking, Platform, Pressable, ScrollView, Settings, StyleSheet, Text, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Application from "expo-application";
import { NavigationContainer, createNavigationContainerRef } from "@react-navigation/native";
import { createNativeStackNavigator, type NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  ErrorBoundary,
  addBreadcrumb,
  captureException,
  captureMessage,
  flush,
  init,
  setUser,
  trackNavigationContainer,
} from "@xrayradar/react-native";

// DSN and token come from .env (see README): EXPO_PUBLIC_XRAYRADAR_DSN, EXPO_PUBLIC_XRAYRADAR_AUTH_TOKEN.
init({
  dsn: process.env.EXPO_PUBLIC_XRAYRADAR_DSN,
  authToken: process.env.EXPO_PUBLIC_XRAYRADAR_AUTH_TOKEN,
  debug: true,
  release: `${Application.applicationId ?? "react-native-expo"}@${Application.nativeApplicationVersion ?? "0.0.0"}`,
  dist: Application.nativeBuildVersion ?? undefined,
  app: {
    name: Application.applicationName ?? undefined,
    version: Application.nativeApplicationVersion ?? undefined,
    build: Application.nativeBuildVersion ?? undefined,
    bundle_id: Application.applicationId ?? undefined,
  },
  storage: AsyncStorage,
});
setUser({ id: "example-user", username: "tester" });

type Routes = { Home: undefined; Details: undefined };
const Stack = createNativeStackNavigator<Routes>();
const navigationRef = createNavigationContainerRef<Routes>();

function Button({ label, onPress, testID }: { label: string; onPress: () => void; testID: string }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" onPress={onPress} style={styles.button}>
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

function Crasher(): never {
  throw new Error("Render crash from <Crasher />");
}

function HomeScreen({ navigation }: NativeStackScreenProps<Routes, "Home">) {
  const [status, setStatus] = useState("Ready");
  const [crash, setCrash] = useState(false);

  // One entry per capture path. Buttons run them, and so do deep links
  // (xrayradar-example://action/<id>, e.g. from adb) and iOS launch arguments (below),
  // so tests can drive the app without tapping.
  const actions: Record<string, { label: string; run: () => void }> = {
    "capture-exception": {
      label: "Capture handled exception",
      run: () => {
        try {
          JSON.parse("{not json");
        } catch (e) {
          const id = captureException(e as Error, { context: { tags: { source: "button" } } });
          setStatus(`Captured exception ${id}`);
        }
      },
    },
    "capture-message": {
      label: "Capture message",
      run: () => setStatus(`Captured message ${captureMessage("Hello from React Native", { level: "info" })}`),
    },
    breadcrumb: {
      label: "Add breadcrumb + failing fetch",
      run: () => {
        addBreadcrumb("Pressed the fetch button", { category: "ui", type: "ui" });
        fetch("https://httpbin.org/status/503?secret=1")
          .then((r) => setStatus(`Fetch returned ${r.status}`))
          .catch((e) => setStatus(`Fetch failed: ${String(e)}`));
      },
    },
    "unhandled-rejection": {
      label: "Unhandled promise rejection",
      run: () => {
        void Promise.reject(new Error("Unhandled rejection from button"));
        setStatus("Rejected a promise without a catch");
      },
    },
    "render-crash": { label: "Crash a render (ErrorBoundary)", run: () => setCrash(true) },
    throw: {
      label: "Throw uncaught error (fatal in release)",
      run: () => {
        throw new Error("Uncaught error from button handler");
      },
    },
    flush: { label: "Retry queued events", run: () => void flush().then(() => setStatus("Flushed queue")) },
    details: { label: "Open Details screen", run: () => navigation.navigate("Details") },
  };
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  useEffect(() => {
    const handle = (url: string | null | undefined) => {
      const id = url?.match(/action\/([\w-]+)/)?.[1];
      if (id) actionsRef.current[id]?.run();
    };
    void Linking.getInitialURL().then(handle);
    const sub = Linking.addEventListener("url", ({ url }) => handle(url));

    // iOS: `xcrun simctl launch <device> <bundle id> -xrayradarActions a,b,c` runs actions in order
    // (launch arguments land in NSUserDefaults, which Settings reads), with no "Open in…?" prompt.
    const timers: ReturnType<typeof setTimeout>[] = [];
    if (Platform.OS === "ios") {
      const list = Settings.get("xrayradarActions");
      if (typeof list === "string") {
        list.split(",").forEach((id, i) => timers.push(setTimeout(() => actionsRef.current[id.trim()]?.run(), 1500 + i * 2500)));
      }
    }
    return () => {
      sub.remove();
      timers.forEach(clearTimeout);
    };
  }, []);

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>XrayRadar React Native example</Text>
      <Text testID="status" style={styles.status}>
        {status}
      </Text>

      {Object.entries(actions).map(([id, a]) => (
        <Button key={id} testID={id} label={a.label} onPress={a.run} />
      ))}

      {crash ? (
        <ErrorBoundary
          fallback={(error, reset) => (
            <View style={styles.fallback}>
              <Text testID="fallback">Caught: {error.message}</Text>
              <Button
                testID="reset"
                label="Reset"
                onPress={() => {
                  setCrash(false);
                  reset();
                }}
              />
            </View>
          )}
        >
          <Crasher />
        </ErrorBoundary>
      ) : null}
    </ScrollView>
  );
}

function DetailsScreen() {
  useEffect(() => {
    addBreadcrumb("Details screen mounted", { category: "ui" });
  }, []);
  return (
    <View style={styles.container}>
      <Text testID="details-title" style={styles.title}>
        Details
      </Text>
      <Button testID="details-error" label="Capture exception here" onPress={() => captureException(new Error("Error on Details"))} />
    </View>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <NavigationContainer ref={navigationRef} onReady={() => trackNavigationContainer(navigationRef)}>
        <Stack.Navigator>
          <Stack.Screen name="Home" component={HomeScreen} />
          <Stack.Screen name="Details" component={DetailsScreen} />
        </Stack.Navigator>
      </NavigationContainer>
      <StatusBar style="auto" />
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, gap: 10 },
  title: { fontSize: 20, fontWeight: "600" },
  status: { fontSize: 13, color: "#444", marginBottom: 8 },
  button: { backgroundColor: "#1f2937", paddingVertical: 12, paddingHorizontal: 14, borderRadius: 8 },
  buttonText: { color: "#fff", fontWeight: "600" },
  fallback: { padding: 12, borderWidth: 1, borderColor: "#e11d48", borderRadius: 8, gap: 8 },
});
