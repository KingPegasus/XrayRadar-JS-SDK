import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { EventPayload } from "@xrayradar/core";
import { ErrorBoundary } from "./ErrorBoundary.js";
import { XrayRadarProvider, useXrayRadar } from "./provider.js";
import { init, resetGlobal } from "./client.js";
import { tick } from "./testUtils.js";

afterEach(() => resetGlobal());

function boundary(props: Partial<ConstructorParameters<typeof ErrorBoundary>[0]> = {}) {
  const b = new ErrorBoundary({ children: "child", ...props });
  b.setState = (s) => Object.assign(b.state, typeof s === "function" ? s(b.state, b.props) : s);
  return b;
}

describe("ErrorBoundary", () => {
  it("renders children until an error, then reports it and shows the default fallback", async () => {
    const sent: EventPayload[] = [];
    init({ transport: { sendEvent: (e) => void sent.push(e) }, integrations: false });
    const onError = vi.fn();
    const b = boundary({ onError });
    expect(b.render()).toBe("child");

    const error = new Error("render failed");
    Object.assign(b.state, ErrorBoundary.getDerivedStateFromError(error));
    b.componentDidCatch(error, { componentStack: "\n    in Screen" });
    await tick();
    expect(onError).toHaveBeenCalledWith(error, { componentStack: "\n    in Screen" });
    expect(sent[0]?.contexts).toMatchObject({ tags: { mechanism: "error-boundary" }, extra: { component_stack: "\n    in Screen" } });

    const fallback = b.render() as ReactElement<{ accessibilityRole: string }>;
    expect(fallback.props.accessibilityRole).toBe("alert");
    b.reset();
    expect(b.render()).toBe("child");
  });

  it("uses a custom fallback (node or function)", () => {
    const error = new Error("x");
    const node = boundary({ fallback: "oops" });
    Object.assign(node.state, { error });
    expect(node.render()).toBe("oops");

    const fn = vi.fn((e: Error, reset: () => void) => `${e.message}:${typeof reset}`);
    const withFn = boundary({ fallback: fn });
    Object.assign(withFn.state, { error });
    expect(withFn.render()).toBe("x:function");
  });

  it("does not throw when no client is initialised", () => {
    expect(() => boundary().componentDidCatch(new Error("x"), { componentStack: null })).not.toThrow();
  });
});

describe("XrayRadarProvider / useXrayRadar", () => {
  it("provides the given or global client", () => {
    const client = init({ debug: true, integrations: false });
    const el = XrayRadarProvider({ children: "c" }) as ReactElement<{ value: unknown }>;
    expect(el.props.value).toBe(client);
    const other = init({ debug: true, integrations: false });
    expect((XrayRadarProvider({ children: "c", client }) as ReactElement<{ value: unknown }>).props.value).toBe(client);
    expect(typeof useXrayRadar).toBe("function");
    expect(other).not.toBe(client);
  });
});
