"use client";

import { useSyncExternalStore } from "react";
import type { PlatformId } from "@/content/download";
import { detectPlatform } from "./detectPlatform";

/** The value never changes after load, so there is nothing to subscribe to. */
const subscribe = () => () => {};

/** The server has no user agent, so it renders the neutral fallback. */
const getServerSnapshot = (): PlatformId | null => null;

/**
 * Reads the visitor's platform without a render/effect round trip.
 *
 * useSyncExternalStore is the right tool here rather than useState + useEffect: it takes an
 * explicit server snapshot, so the server and the first client render agree by construction
 * instead of by convention, and there is no cascading re-render on mount.
 *
 * detectPlatform returns a string or null — a primitive — so repeated getSnapshot calls
 * compare equal and cannot loop.
 */
export function usePlatform(): PlatformId | null {
  return useSyncExternalStore(subscribe, detectPlatform, getServerSnapshot);
}
