import type { NextConfig } from "next";

const noReferrer = { key: "Referrer-Policy", value: "no-referrer" };
const secretPage = [
  noReferrer,
  { key: "Cache-Control", value: "private, no-store" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        // Other sites can't show ours in a frame, and trick people into clicking.
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
      // The browser can keep this page's policy when it moves on to a host page.
      { source: "/", headers: [noReferrer] },
      // These addresses contain secrets.
      { source: "/pickup/:path*", headers: secretPage },
      // These pages are about one person or team. The address of an invite is all that
      // someone needs to join, and the callback's address contains a code.
      { source: "/account/:path*", headers: secretPage },
    ];
  },
  // `next dev` would otherwise print pickup links, invites, sign-in codes and the names
  // people enter.
  logging: {
    incomingRequests: {
      ignore: [/^\/pickup\//, /^\/account\/callback/, /^\/account\/join\//],
    },
    serverFunctions: false,
  },
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // Otherwise `next build` can fail for coding agents on unchanged code when a
    // security advisory comes out. Advisories are handled as their own task.
    agentUpgrade: false,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
