/**
 * Minimal type declarations for the parts of `react-native` this package uses.
 * Only used to compile this package (see tsconfig `paths`); apps get the real types
 * from their own `react-native` install, since `react-native` stays external in the build.
 */
import type { ComponentType, ReactNode } from "react";

export interface PlatformConstants {
  reactNativeVersion?: { major: number; minor: number; patch: number; prerelease?: string | number | null };
  // Android
  Brand?: string;
  Manufacturer?: string;
  Model?: string;
  Release?: string;
  // iOS
  systemName?: string;
  osVersion?: string;
  interfaceIdiom?: string;
  [key: string]: unknown;
}

export const Platform: {
  OS: "ios" | "android" | "web" | "windows" | "macos" | string;
  Version: number | string;
  constants: PlatformConstants;
  isPad?: boolean;
  isTV?: boolean;
};

export const Dimensions: {
  get(dim: "window" | "screen"): { width: number; height: number; scale: number; fontScale: number };
};

export type AppStateStatus = "active" | "background" | "inactive" | "unknown" | "extension";

export const AppState: {
  currentState: AppStateStatus;
  addEventListener(type: "change", listener: (state: AppStateStatus) => void): { remove(): void };
};

export interface ViewProps {
  style?: unknown;
  accessibilityRole?: string;
  children?: ReactNode;
}
export interface TextProps {
  style?: unknown;
  selectable?: boolean;
  children?: ReactNode;
}
export interface PressableProps {
  onPress?: () => void;
  accessibilityRole?: string;
  style?: unknown;
  children?: ReactNode;
}

export const View: ComponentType<ViewProps>;
export const Text: ComponentType<TextProps>;
export const Pressable: ComponentType<PressableProps>;

// Test-only helpers exported by test/react-native-mock.ts (not part of react-native).
export function __emitAppState(state: string): void;
export function __appStateListenerCount(): number;
