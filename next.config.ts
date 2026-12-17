import { withPayload } from "@payloadcms/next/withPayload";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* The 3D viewer files in public/vendor sit under versioned folders, so a
   * name never changes content: browsers can keep them for a year instead of
   * re-checking every visit (owner, 2026-12-17). A new version gets a new folder. */
  async headers() {
    return [
      { source: "/vendor/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    ];
  },
};

export default withPayload(nextConfig);
