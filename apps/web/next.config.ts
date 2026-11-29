import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

const nextConfig: NextConfig = {
  // Without this, Next defaults the tracing root to this project directory
  // (apps/web), notices the lockfile actually lives two levels up, and warns
  // about the mismatch — plus traces don't cross the workspace boundary
  // correctly under the hoisted linker. Pin it explicitly to the repo root.
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
};

export default nextConfig;
