/**
 * Security headers for every API response. The API only serves JSON (and redirects for OAuth),
 * so the Content-Security-Policy allows nothing to load and nothing to frame it. The web app's
 * own headers (CSP for pages) are in apps/web/next.config.mjs.
 */
function securityHeaders({ production = process.env.NODE_ENV === "production" } = {}) {
  return (req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    // HTTPS only from now on (production is served over HTTPS; local development isn't).
    if (production) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    next();
  };
}

module.exports = securityHeaders;
