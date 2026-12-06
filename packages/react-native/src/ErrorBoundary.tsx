import { Component, type ErrorInfo, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { captureException } from "./client.js";

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** Shown instead of the children after an error. A function gets the error and a `reset` callback. */
  fallback?: ReactNode | ((error: Error, reset: () => void) => ReactNode);
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Catches render errors in its children, reports them, and shows a fallback.
 * Render errors do not reach the global handler in release builds, so wrap your root with this.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    captureException(error, {
      context: {
        tags: { mechanism: "error-boundary" },
        extra: errorInfo.componentStack ? { component_stack: errorInfo.componentStack } : undefined,
      },
    });
    this.props.onError?.(error, errorInfo);
  }

  reset = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const { fallback } = this.props;
    if (typeof fallback === "function") return fallback(error, this.reset);
    if (fallback !== undefined) return fallback;
    return (
      <View accessibilityRole="alert" style={styles.container}>
        <Text style={styles.title}>Something went wrong</Text>
        <Text style={styles.message} selectable>
          {error.message}
        </Text>
        <Pressable accessibilityRole="button" onPress={this.reset} style={styles.button}>
          <Text style={styles.buttonText}>Try again</Text>
        </Pressable>
      </View>
    );
  }
}

const styles = {
  container: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  title: { fontSize: 18, fontWeight: "600", marginBottom: 8 },
  message: { fontSize: 14, color: "#555", textAlign: "center", marginBottom: 16 },
  button: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 6, backgroundColor: "#222" },
  buttonText: { color: "#fff", fontWeight: "600" },
} as const;
