import { describe, expect, it } from "vitest";
import { parseReactNativeStack } from "./stack.js";

describe("parseReactNativeStack", () => {
  it("parses a Hermes release stack (address at ...)", () => {
    const stack = [
      "TypeError: undefined is not a function",
      "    at onPress (address at index.android.bundle:1:345678)",
      "    at _performTransitionSideEffects (address at index.android.bundle:1:123)",
      "    at anonymous (native)",
    ].join("\n");
    const frames = parseReactNativeStack(stack);
    expect(frames).toHaveLength(3);
    // Oldest call first; the throwing frame is last.
    expect(frames[2]).toMatchObject({ function: "onPress", filename: "index.android.bundle", lineno: 1, colno: 345678, in_app: true });
    expect(frames[0]).toMatchObject({ function: "anonymous", filename: "[native code]", in_app: false });
  });

  it("parses a Hermes dev stack and drops the Metro query string", () => {
    const stack =
      "Error: boom\n    at handle (http://10.0.2.2:8081/index.bundle?platform=android&dev=true&minify=false:120:34)";
    const [frame] = parseReactNativeStack(stack);
    expect(frame).toMatchObject({
      function: "handle",
      filename: "index.bundle",
      abs_path: "http://10.0.2.2:8081/index.bundle?platform=android&dev=true&minify=false",
      lineno: 120,
      colno: 34,
    });
  });

  it("parses frames without a function name", () => {
    const [frame] = parseReactNativeStack("Error\n    at http://localhost:8081/index.bundle:5:6");
    expect(frame).toMatchObject({ function: "?", filename: "index.bundle", lineno: 5, colno: 6 });
  });

  it("parses JavaScriptCore stacks", () => {
    const frames = parseReactNativeStack(
      "doThing@http://localhost:8081/index.bundle?platform=ios:10:20\nmap@[native code]\nglobal code@main.jsbundle:1:2"
    );
    expect(frames.map((f) => f.function)).toEqual(["global code", "map", "doThing"]);
    expect(frames[1]).toMatchObject({ filename: "[native code]", in_app: false });
    expect(frames[2]).toMatchObject({ filename: "index.bundle", lineno: 10, colno: 20 });
  });

  it("replaces on-device file paths with app:///<bundle>", () => {
    const frames = parseReactNativeStack(
      [
        "Error: x",
        "    at run (/Users/someone/Library/Developer/Xcode/DerivedData/App/Build/Products/Release-iphonesimulator/main.jsbundle:59237:40)",
        "    at go (file:///private/var/containers/Bundle/Application/1F2E/App.app/main.jsbundle:10:2)",
      ].join("\n")
    );
    expect(frames.map((f) => f.abs_path)).toEqual(["app:///main.jsbundle", "app:///main.jsbundle"]);
    expect(frames[1]).toMatchObject({ filename: "main.jsbundle", lineno: 59237, colno: 40 });
  });

  it("marks node_modules frames as not in app", () => {
    const [frame] = parseReactNativeStack("Error\n    at f (http://h:8081/node_modules/lib/x.js:1:2)");
    expect(frame?.in_app).toBe(false);
  });

  it("never reads a Hermes message line as a frame", () => {
    const frames = parseReactNativeStack("Error: failed to reach user@api.example.com:443\n    at load (address at index.android.bundle:1:99)");
    expect(frames).toHaveLength(1);
    expect(frames[0]?.function).toBe("load");
  });

  it("reads JavaScriptCore global code frames", () => {
    const frames = parseReactNativeStack("global code@/var/app/main.jsbundle:3:4");
    expect(frames[0]).toMatchObject({ function: "global code", lineno: 3, abs_path: "app:///main.jsbundle" });
  });

  it("returns [] for empty input and skips unparseable lines", () => {
    expect(parseReactNativeStack(undefined)).toEqual([]);
    expect(parseReactNativeStack("just text\nmore@text")).toEqual([]);
  });
});
