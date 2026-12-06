import { Dimensions, Platform } from "react-native";
import type { AppContext, DeviceContext, OsContext, RuntimeContext } from "@xrayradar/core";

export interface MobileContexts {
  device: DeviceContext;
  os: OsContext;
  runtime: RuntimeContext;
  app?: AppContext;
}

/**
 * Device, OS and runtime details available from React Native itself (no extra native
 * modules). Read once at init; screen size is read again per event since it can change.
 */
export function collectContexts(app?: AppContext): MobileContexts {
  const c = (Platform.constants ?? {}) as Record<string, unknown>;
  const os = Platform.OS;

  const device: DeviceContext = { family: os === "ios" ? (Platform.isPad ? "iPad" : "iPhone") : capitalize(os) };
  if (os === "android") {
    if (typeof c["Model"] === "string") device.model = c["Model"];
    if (typeof c["Manufacturer"] === "string") device.manufacturer = c["Manufacturer"];
    if (typeof c["Brand"] === "string") device.brand = c["Brand"];
  } else if (os === "ios" && typeof c["interfaceIdiom"] === "string") {
    device.model = c["interfaceIdiom"] === "pad" ? "iPad" : "iPhone";
  }
  Object.assign(device, screenContext());

  if (os === "web") {
    // React Native Web: the browser runs the code, and it has no OS version or React Native version to report.
    return withApp({ device, os: { name: "Web" }, runtime: { name: "react-native-web", engine: "browser" } }, app);
  }

  const osContext: OsContext = { name: osName(os, c), version: osVersion(os, c) };
  if (os === "android" && typeof Platform.Version === "number") osContext["api_level"] = Platform.Version;

  const runtime: RuntimeContext = {
    name: "react-native",
    version: reactNativeVersion(c),
    engine: isHermes() ? "hermes" : "jsc",
  };

  return withApp({ device, os: osContext, runtime }, app);
}

function withApp(contexts: MobileContexts, app?: AppContext): MobileContexts {
  return app ? { ...contexts, app } : contexts;
}

export function screenContext(): Pick<DeviceContext, "screen_width" | "screen_height" | "screen_density"> {
  try {
    const s = Dimensions.get("screen");
    return { screen_width: Math.round(s.width * s.scale), screen_height: Math.round(s.height * s.scale), screen_density: s.scale };
  } catch {
    return {};
  }
}

export function isHermes(): boolean {
  return typeof (globalThis as unknown as { HermesInternal?: unknown }).HermesInternal === "object";
}

function osName(os: string, c: Record<string, unknown>): string {
  if (os === "ios") return typeof c["systemName"] === "string" ? c["systemName"] : "iOS";
  if (os === "android") return "Android";
  return capitalize(os);
}

function osVersion(os: string, c: Record<string, unknown>): string {
  if (os === "ios" && typeof c["osVersion"] === "string") return c["osVersion"];
  if (os === "android" && typeof c["Release"] === "string") return c["Release"];
  return String(Platform.Version ?? "unknown");
}

function reactNativeVersion(c: Record<string, unknown>): string {
  const v = c["reactNativeVersion"] as { major?: number; minor?: number; patch?: number; prerelease?: unknown } | undefined;
  if (!v || typeof v.major !== "number") return "unknown";
  const base = `${v.major}.${v.minor ?? 0}.${v.patch ?? 0}`;
  return v.prerelease != null && v.prerelease !== "" ? `${base}-${String(v.prerelease)}` : base;
}

function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}
