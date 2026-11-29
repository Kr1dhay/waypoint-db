import type { PlatformId } from "@/content/download";

/**
 * Best-effort platform detection, browser only.
 *
 * Callers must run this in an effect and start from a neutral server-rendered default —
 * detecting during render would produce different markup on the server and the client and
 * trip a hydration mismatch.
 */
export function detectPlatform(): PlatformId | null {
  if (typeof navigator === "undefined") return null;

  const source = `${navigator.userAgent} ${navigator.platform ?? ""}`.toLowerCase();

  if (source.includes("mac")) return "mac";
  if (source.includes("win")) return "windows";
  if (source.includes("linux") || source.includes("x11")) return "linux";

  return null;
}
