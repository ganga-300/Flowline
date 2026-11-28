/** @type {import('next').NextConfig} */

// The API the browser may talk to (fetch); everything else must come from this site.
const apiOrigin = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").origin;
  } catch {
    return "http://localhost:4000";
  }
})();
const isDev = process.env.NODE_ENV !== "production";

// Content-Security-Policy: scripts, styles, fonts and images only from this site (fonts are
// self-hosted by next/font), network requests only to the API, never framed. Next.js renders
// small inline scripts, so 'unsafe-inline' stays for scripts; injected code still can't load
// other scripts or send data anywhere but the API. Development also needs eval and the
// hot-reload websocket.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self' ${apiOrigin}${isDev ? " ws: wss:" : ""}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig = {
  // "Zaps" were renamed to "Flows": old links (bookmarks, emails, alerts) keep working.
  async redirects() {
    return [{ source: "/zaps/:path*", destination: "/flows/:path*", permanent: true }];
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
