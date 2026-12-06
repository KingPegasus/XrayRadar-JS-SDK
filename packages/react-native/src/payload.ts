import type { EventPayload } from "@xrayradar/core";

export interface TrimLimits {
  message: number;
  breadcrumbs: number;
  frames: number;
}

export const SEND_LIMITS: TrimLimits = { message: 1000, breadcrumbs: 50, frames: 50 };

/** Tighter limits for events kept on the device, so the saved queue stays small. */
export const STORE_LIMITS: TrimLimits = { message: 1000, breadcrumbs: 30, frames: 50 };

/**
 * Copy of `event` with the message, breadcrumbs and stack frames cut down.
 * Keeps the newest breadcrumbs and the innermost frames (frames are oldest first).
 */
export function truncatePayload(event: EventPayload, limits: TrimLimits = SEND_LIMITS): EventPayload {
  const out: EventPayload = { ...event };
  if (out.message && out.message.length > limits.message) out.message = out.message.slice(0, limits.message - 3) + "...";
  if (out.breadcrumbs && out.breadcrumbs.length > limits.breadcrumbs) out.breadcrumbs = out.breadcrumbs.slice(-limits.breadcrumbs);
  if (out.exception?.values) {
    out.exception = {
      values: out.exception.values.map((v) =>
        v.stacktrace?.frames && v.stacktrace.frames.length > limits.frames
          ? { ...v, stacktrace: { frames: v.stacktrace.frames.slice(-limits.frames) } }
          : v
      ),
    };
  }
  return out;
}
