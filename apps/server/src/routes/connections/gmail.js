const express = require("express");
const { fetchWithTimeout } = require("../../../../worker/src/fetchWithTimeout");
const { signOAuthState, verifyOAuthState, safeReturnUrl } = require("../../lib/authTokens");
const router = express.Router();
const prisma = require("../../prismaClient");
const { allowedOrigins } = require("../../config");
const { handleSignInCallback } = require("../../lib/signInProviders");
const { oauthStartAuth, redirectWithError, notConfiguredMessage } = require("../../lib/oauthStart");

/**
 * GET /connections/gmail/start
 * Initiates the Google OAuth 2.0 flow for Gmail permissions.
 * Expects JWT token in Authorization header or query parameter `token`.
 */
router.get("/start", oauthStartAuth, (req, res) => {
  const userId = req.userId;

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || "http://localhost:4000/connections/gmail/callback";

  if (!clientId || !clientSecret) {
    const missing = [!clientId && "GOOGLE_CLIENT_ID", !clientSecret && "GOOGLE_CLIENT_SECRET"].filter(Boolean);
    return redirectWithError(res, req.query.returnUrl, notConfiguredMessage("Gmail", missing));
  }

  // Create signed state token containing userId for CSRF protection and account binding
  const stateToken = signOAuthState({ userId, provider: "gmail", returnUrl: req.query.returnUrl });

  const scopes = [
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
  ];

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: scopes.join(" "),
    access_type: "offline",
    // select_account: let the user pick which Google account to connect.
    // consent: required so Google returns a refresh token on every connect.
    prompt: "select_account consent",
    state: stateToken,
  });

  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

/**
 * GET /connections/gmail/callback
 * Handles Google OAuth 2.0 redirect callback.
 * Validates state token, exchanges code for access/refresh tokens, fetches email, and persists connection.
 */
router.get("/callback", async (req, res) => {
  // The same address also finishes "Continue with Google" (lib/signInProviders.js).
  if (await handleSignInCallback(req, res, "google")) return;

  const { code, state, error: googleError } = req.query;
  const frontendAppUrl = allowedOrigins()[0]; // first FRONTEND_URL entry

  let decodedState = {};
  try {
    if (state) {
      decodedState = verifyOAuthState(state, "gmail");
      req.userId = decodedState.userId;
    }
  } catch {
    // continue
  }

  const returnUrl = safeReturnUrl(decodedState.returnUrl);
  const redirectSep = returnUrl.includes("?") ? "&" : "?";

  if (googleError) {
    return res.redirect(`${frontendAppUrl}${returnUrl}${redirectSep}error=${encodeURIComponent(`Google OAuth denied: ${googleError}`)}`);
  }

  if (!code || !state || !req.userId) {
    return res.redirect(`${frontendAppUrl}${returnUrl}${redirectSep}error=${encodeURIComponent("Invalid or expired OAuth state token")}`);
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || "http://localhost:4000/connections/gmail/callback";

  try {
    // 1. Server-side authorization code exchange for tokens
    const tokenRes = await fetchWithTimeout("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    const tokenData = await tokenRes.json();

    if (!tokenRes.ok || tokenData.error) {
      const errMsg = tokenData.error_description || tokenData.error || "Token exchange failed";
      return res.redirect(`${frontendAppUrl}${returnUrl}${redirectSep}error=${encodeURIComponent(errMsg)}`);
    }

    // 2. Fetch user identity (email) from Google UserInfo endpoint
    let accountEmail = "";
    if (tokenData.access_token) {
      try {
        const userInfoRes = await fetchWithTimeout("https://www.googleapis.com/oauth2/v2/userinfo", {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        if (userInfoRes.ok) {
          const userInfo = await userInfoRes.json();
          accountEmail = userInfo.email || "";
        }
      } catch (err) {
        console.warn("[Gmail OAuth] Unable to fetch userinfo:", err.message);
      }
    }

    const providerValue = accountEmail ? `gmail:${accountEmail}` : "gmail";

    // 3. Persist connection record linked to req.userId. Reconnecting the same Google account
    //    refreshes its existing row instead of adding a duplicate; without a known email we
    //    can't tell accounts apart, so always create.
    const existing = accountEmail
      ? await prisma.connection.findFirst({
          where: { userId: req.userId, provider: providerValue },
          orderBy: { createdAt: "desc" },
        })
      : null;

    const connection = existing
      ? await prisma.connection.update({
          where: { id: existing.id },
          data: {
            accessToken: tokenData.access_token,
            // Google may omit refresh_token on re-consent; keep the stored one in that case.
            ...(tokenData.refresh_token ? { refreshToken: tokenData.refresh_token } : {}),
            // A fresh token: whatever made the account "needs reconnect" is resolved.
            status: "OK",
            lastError: null,
            lastErrorAt: null,
          },
        })
      : await prisma.connection.create({
          data: {
            provider: providerValue,
            accessToken: tokenData.access_token,
            refreshToken: tokenData.refresh_token || null,
            userId: req.userId,
          },
        });

    // 4. Redirect user back to starting page with connection ID
    return res.redirect(`${frontendAppUrl}${returnUrl}${redirectSep}connected=gmail&connectionId=${connection.id}`);
  } catch (err) {
    console.error("[Gmail OAuth Callback Error]:", err);
    return res.redirect(`${frontendAppUrl}${returnUrl}${redirectSep}error=${encodeURIComponent(err.message || "OAuth processing failed")}`);
  }
});

module.exports = router;
