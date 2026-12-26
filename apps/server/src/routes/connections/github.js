const express = require("express");
const { fetchWithTimeout } = require("../../../../worker/src/fetchWithTimeout");
const { signOAuthState, verifyOAuthState, safeReturnUrl } = require("../../lib/authTokens");
const router = express.Router();
const prisma = require("../../prismaClient");
const requireAuth = require("../../middleware/auth");
const { allowedOrigins } = require("../../config");
const { handleSignInCallback } = require("../../lib/signInProviders");
const { oauthStartAuth, redirectWithError, notConfiguredMessage } = require("../../lib/oauthStart");

/**
 * GET /connections/github/start
 * Initiates the GitHub OAuth flow
 */
router.get("/start", oauthStartAuth, (req, res) => {
  const userId = req.userId;
  const clientId = process.env.GITHUB_CLIENT_ID;
  const redirectUri = process.env.GITHUB_REDIRECT_URI || "http://localhost:4000/connections/github/callback";

  if (!clientId) {
    return redirectWithError(res, req.query.returnUrl, notConfiguredMessage("GitHub", ["GITHUB_CLIENT_ID"]));
  }

  const stateToken = signOAuthState({ userId, provider: "github", returnUrl: req.query.returnUrl });

  const scopes = ["repo", "user:email"];

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: scopes.join(" "),
    state: stateToken,
    // Always show GitHub's account picker so users can connect an account other
    // than the one currently signed in on github.com.
    prompt: "select_account",
  });

  res.redirect(`https://github.com/login/oauth/authorize?${params.toString()}`);
});

/**
 * GET /connections/github/callback
 * Handles GitHub OAuth callback
 */
router.get("/callback", async (req, res) => {
  // The same address also finishes "Continue with GitHub" (lib/signInProviders.js).
  if (await handleSignInCallback(req, res, "github")) return;

  const { code, state, error: ghError } = req.query;
  const frontendAppUrl = allowedOrigins()[0]; // first FRONTEND_URL entry

  let decodedState = {};
  try {
    if (state) {
      decodedState = verifyOAuthState(state, "github");
      req.userId = decodedState.userId;
    }
  } catch {
    // continue
  }

  const returnUrl = safeReturnUrl(decodedState.returnUrl);
  const redirectSep = returnUrl.includes("?") ? "&" : "?";

  if (ghError) {
    return res.redirect(`${frontendAppUrl}${returnUrl}${redirectSep}error=${encodeURIComponent(`GitHub OAuth denied: ${ghError}`)}`);
  }

  if (!code || !state || !req.userId) {
    return res.redirect(`${frontendAppUrl}${returnUrl}${redirectSep}error=${encodeURIComponent("Invalid or expired OAuth state token")}`);
  }

  const clientId = process.env.GITHUB_CLIENT_ID;
  const clientSecret = process.env.GITHUB_CLIENT_SECRET;
  const redirectUri = process.env.GITHUB_REDIRECT_URI || "http://localhost:4000/connections/github/callback";

  try {
    const tokenRes = await fetchWithTimeout("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
    });

    const tokenData = await tokenRes.json();

    if (!tokenData.access_token) {
      return res.redirect(`${frontendAppUrl}${returnUrl}${redirectSep}error=${encodeURIComponent(tokenData.error_description || "GitHub token exchange failed")}`);
    }

    // Fetch user profile from GitHub
    let username = "";
    try {
      const userRes = await fetchWithTimeout("https://api.github.com/user", {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          "User-Agent": "Flowline-App",
        },
      });
      if (userRes.ok) {
        const userData = await userRes.json();
        username = userData.login || "";
      }
    } catch (err) {
      console.warn("[GitHub OAuth] Could not fetch user profile:", err.message);
    }

    const providerValue = username ? `github:${username}` : "github";

    // Reconnecting the same GitHub account refreshes its existing row instead of adding a
    // duplicate. Without a known login we can't tell accounts apart, so always create.
    const existing = username
      ? await prisma.connection.findFirst({
          where: { userId: req.userId, provider: providerValue },
          orderBy: { createdAt: "desc" },
        })
      : null;

    const connection = existing
      ? await prisma.connection.update({
          where: { id: existing.id },
          // A fresh token: whatever made the account "needs reconnect" is resolved.
          data: { accessToken: tokenData.access_token, status: "OK", lastError: null, lastErrorAt: null },
        })
      : await prisma.connection.create({
          data: {
            provider: providerValue,
            accessToken: tokenData.access_token,
            userId: req.userId,
          },
        });

    return res.redirect(`${frontendAppUrl}${returnUrl}${redirectSep}connected=github&connectionId=${connection.id}`);
  } catch (err) {
    console.error("[GitHub OAuth Callback Error]:", err);
    return res.redirect(`${frontendAppUrl}${returnUrl}${redirectSep}error=${encodeURIComponent(err.message || "OAuth processing failed")}`);
  }
});

/**
 * GET /connections/github/repos
 * Query options:
 * - owner (optional): GitHub username or org name (e.g. 'openfoodfacts')
 * - connectionId (optional): specific GitHub connection ID
 */
router.get("/repos", requireAuth, async (req, res) => {
  const { connectionId, owner } = req.query;

  let accessToken = null;
  if (connectionId) {
    const conn = await prisma.connection.findFirst({
      where: { id: connectionId, userId: req.userId },
    });
    if (conn) accessToken = conn.accessToken;
  } else {
    const defaultConn = await prisma.connection.findFirst({
      where: { userId: req.userId, provider: { startsWith: "github" } },
      orderBy: { createdAt: "desc" },
    });
    if (defaultConn) accessToken = defaultConn.accessToken;
  }

  const headers = {
    "User-Agent": "Flowline-App",
    Accept: "application/vnd.github.v3+json",
  };

  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  } else if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  try {
    if (owner && owner.trim()) {
      const cleanOwner = encodeURIComponent(owner.trim());
      let url = `https://api.github.com/orgs/${cleanOwner}/repos?per_page=100&sort=updated`;
      let ghRes = await fetchWithTimeout(url, { headers });

      if (!ghRes.ok) {
        url = `https://api.github.com/users/${cleanOwner}/repos?per_page=100&sort=updated`;
        ghRes = await fetchWithTimeout(url, { headers });
      }

      if (!ghRes.ok) {
        return res.status(ghRes.status).json({
          error: `Could not fetch repositories for "${owner}". ${ghRes.statusText}`,
          repos: [],
        });
      }

      const repos = await ghRes.json();
      return res.json({
        repos: Array.isArray(repos)
          ? repos.map((r) => ({
              full_name: r.full_name,
              name: r.name,
              description: r.description || "",
              private: r.private || false,
              stars: r.stargazers_count || 0,
            }))
          : [],
      });
    }

    // No owner specified: fetch user's own repositories
    if (!accessToken) {
      return res.status(200).json({
        hasConnection: false,
        repos: [],
        message: "No GitHub connection found. Connect your GitHub account to see your personal repos.",
      });
    }

    const url = "https://api.github.com/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member";
    const ghRes = await fetchWithTimeout(url, { headers });

    if (!ghRes.ok) {
      return res.status(ghRes.status).json({
        error: `Failed to fetch your repositories: ${ghRes.statusText}`,
        repos: [],
      });
    }

    const repos = await ghRes.json();
    return res.json({
      hasConnection: true,
      repos: Array.isArray(repos)
        ? repos.map((r) => ({
            full_name: r.full_name,
            name: r.name,
            description: r.description || "",
            private: r.private || false,
            stars: r.stargazers_count || 0,
          }))
        : [],
    });
  } catch (err) {
    console.error("[GitHub repos fetch error]:", err.message);
    return res.status(500).json({ error: err.message, repos: [] });
  }
});

module.exports = router;
