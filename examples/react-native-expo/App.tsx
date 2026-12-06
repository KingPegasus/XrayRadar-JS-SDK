import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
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

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>XrayRadar React Native example</Text>
      <Text testID="status" style={styles.status}>
        {status}
      </Text>

      <Button
        testID="capture-exception"
        label="Capture handled exception"
        onPress={() => {
          try {
            JSON.parse("{not json");
          } catch (e) {
            const id = captureException(e as Error, { context: { tags: { source: "button" } } });
            setStatus(`Captured exception ${id}`);
          }
        }}
      />
      <Button
        testID="capture-message"
        label="Capture message"
        onPress={() => setStatus(`Captured message ${captureMessage("Hello from React Native", { level: "info" })}`)}
      />
      <Button
        testID="breadcrumb"
        label="Add breadcrumb + failing fetch"
        onPress={() => {
          addBreadcrumb("Pressed the fetch button", { category: "ui", type: "ui" });
          fetch("https://httpbin.org/status/503?secret=1")
            .then((r) => setStatus(`Fetch returned ${r.status}`))
            .catch((e) => setStatus(`Fetch failed: ${String(e)}`));
        }}
      />
      <Button
        testID="unhandled-rejection"
        label="Unhandled promise rejection"
        onPress={() => {
          void Promise.reject(new Error("Unhandled rejection from button"));
          setStatus("Rejected a promise without a catch");
        }}
      />
      <Button testID="render-crash" label="Crash a render (ErrorBoundary)" onPress={() => setCrash(true)} />
      <Button
        testID="throw"
        label="Throw uncaught error (fatal in release)"
        onPress={() => {
          throw new Error("Uncaught error from button handler");
        }}
      />
      <Button testID="flush" label="Retry queued events" onPress={() => void flush().then(() => setStatus("Flushed queue"))} />
      <Button testID="details" label="Open Details screen" onPress={() => navigation.navigate("Details")} />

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
