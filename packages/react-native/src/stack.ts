import type { StackFrame } from "@xrayradar/core";

/**
 * Parse a React Native stack trace into frames (oldest call first, like the other SDKs).
 *
 * Handles the formats React Native produces:
 * - Hermes release: `    at fn (address at index.android.bundle:1:123456)`
 * - Hermes dev (Metro): `    at fn (http://10.0.2.2:8081/index.bundle?platform=android&dev=true:120:34)`
 * - Hermes native: `    at fn (native)`
 * - V8 style without a function: `    at http://host/index.bundle:1:2`
 * - JavaScriptCore: `fn@http://localhost:8081/index.bundle?platform=ios:120:34` or `fn@[native code]`
 */
export function parseReactNativeStack(stack: string | undefined): StackFrame[] {
  if (!stack) return [];
  const lines = stack.split("\n");
  // Hermes/V8 stacks start with the "Name: message" line(s). Once any line is an "at" frame,
  // read only "at" lines, so a message containing "@host:123" never becomes a frame.
  const v8 = lines.some((l) => V8_LINE.test(l));
  const frames: StackFrame[] = [];
  for (const raw of lines) {
    const frame = parseLine(raw, v8);
    if (frame) frames.push(frame);
  }
  return frames.reverse();
}

const V8_LINE = /^\s*at /;
const V8_WITH_FN = /^\s*at (.*?) \((.*)\)\s*$/;
const V8_NO_FN = /^\s*at (.+)$/;
// JavaScriptCore: "fn@location". Function names have no spaces, except JSC's own
// "global code", "eval code" and "module code".
const JSC = /^\s*([^\s@]*|(?:global|eval|module) code)@(.*)$/;
const LOCATION = /^(.*?):(\d+)(?::(\d+))?$/;

function parseLine(line: string, v8: boolean): StackFrame | null {
  let fn: string | undefined;
  let location: string | undefined;

  let m = line.match(V8_WITH_FN);
  if (m) {
    fn = m[1];
    location = m[2];
  } else if ((m = line.match(V8_NO_FN))) {
    location = m[1];
  } else if (!v8 && (m = line.match(JSC))) {
    fn = m[1];
    location = m[2];
  } else {
    return null;
  }

  const functionName = fn && fn.trim().length > 0 ? fn.trim() : "?";
  const loc = (location ?? "").trim();

  if (loc === "native" || loc === "[native code]" || loc === "") {
    return { filename: "[native code]", function: functionName, lineno: 0, abs_path: "[native code]", in_app: false };
  }

  const cleaned = loc.replace(/^address at /, "");
  const lm = cleaned.match(LOCATION);
  if (!lm) return null;

  const absPath = lm[1] ?? "";
  const filename = normalizeFilename(absPath);
  return {
    filename,
    function: functionName,
    lineno: parseInt(lm[2] ?? "0", 10) || 0,
    colno: lm[3] ? parseInt(lm[3], 10) || undefined : undefined,
    abs_path: isFilePath(absPath) ? `app:///${filename}` : absPath,
    in_app: isInApp(absPath),
  };
}

/**
 * Drop the Metro query string and the dev-server origin so the same frame groups
 * together across devices: `http://10.0.2.2:8081/index.bundle?platform=android` → `index.bundle`.
 */
function normalizeFilename(path: string): string {
  const noQuery = path.split("?")[0] ?? path;
  const slash = noQuery.lastIndexOf("/");
  return slash >= 0 ? noQuery.slice(slash + 1) : noQuery;
}

/**
 * On iOS the bundle frame is an absolute path on the device, which includes the app
 * container UUID (or, on a simulator, the developer's user name). Report it as
 * `app:///main.jsbundle` instead, so events carry no local paths and group across installs.
 */
function isFilePath(path: string): boolean {
  return path.startsWith("/") || path.startsWith("file://");
}

function isInApp(path: string): boolean {
  // A release bundle puts app code and node_modules in one file, so only dev
  // (unbundled module paths) can tell them apart. Default to in-app.
  return !path.includes("/node_modules/");
}
