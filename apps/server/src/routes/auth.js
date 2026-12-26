const crypto = require("crypto");
const express = require("express");
const router = express.Router();
const prisma = require("../prismaClient");
const bcrypt = require("bcrypt");
const { signSessionToken } = require("../lib/authTokens");
const { lockedForSeconds, recordFailure, clearFailures } = require("../lib/loginThrottle");
const requireAuth = require("../middleware/auth");
const { sendEmail, appUrl, confirmEmailEmail, passwordResetEmail } = require("../../../worker/src/email");
const { cleanupExpiredDemos, demoLimitReached, createDemoAccount, isDemoEmail } = require("../lib/demoAccount");
const { signupLimit, demoLimit, resetLimit } = require("../lib/ipLimiter");
const { normalizeEmail, emailAddressProblem } = require("../lib/emailAddress");
const { startUrl, configuredProviders, exchangeCode } = require("../lib/signInProviders");

// GitHub/Slack/Gmail accounts are connected through /connections/<app>/start (routes/connections).

router.get("/connections", requireAuth, async (req, res) => {
  const connections = await prisma.connection.findMany({
    where: { userId: req.userId },
    select: { id: true, provider: true, createdAt: true },
  });
  res.json({ connections });
});

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 72; // bcrypt ignores everything after 72 bytes
const WRONG_LOGIN = "Incorrect email or password.";

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
// An emailed link's secret: the email gets the token, the database only its hash.
function newLinkToken() {
  const token = crypto.randomBytes(32).toString("base64url");
  return { token, tokenHash: hashToken(token) };
}

// Emails sent to one address on someone's request (confirm, reset): a few per hour, so the
// forms can't be used to flood an inbox.
const EMAILS_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;
const recentEmails = new Map(); // email -> [timestamps]
function tooManyEmails(email, now = Date.now()) {
  const recent = (recentEmails.get(email) || []).filter((t) => now - t < HOUR_MS);
  if (recent.length >= EMAILS_PER_HOUR) return true;
  recentEmails.set(email, [...recent, now]);
  if (recentEmails.size > 10_000) recentEmails.delete(recentEmails.keys().next().value);
  return false;
}
const TOO_MANY_EMAILS = "We've already sent several emails to this address. Check your inbox and spam folder, or try again in an hour.";

/** The wrong password for an account that has none is still just a wrong password. */
const passwordMatches = async (password, user) => Boolean(user?.password) && typeof password === "string" && bcrypt.compare(password, user.password);

// Both fields must be non-empty text (anything else would reach Prisma/bcrypt and cause a 500).
function credentialsError(email, password) {
  if (typeof email !== "string" || !email.trim() || typeof password !== "string" || !password) {
    return "Enter your email and password.";
  }
  return null;
}

function newPasswordError(password) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`;
  }
  if (Buffer.byteLength(password) > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters for your password.`;
  return null;
}

// Accounts created before emails were normalized may be stored with capitals.
async function findUserByEmail(email) {
  return (
    (await prisma.user.findUnique({ where: { email } })) ||
    (await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } }))
  );
}

const publicUser = (user) => ({
  id: user.id,
  email: user.email,
  createdAt: user.createdAt,
  emailAlerts: user.emailAlerts ?? true,
  isDemo: isDemoEmail(user.email),
  hasPassword: Boolean(user.password),
});

// ── Sign up: the account is created only when the emailed link is opened ──

const CONFIRM_TTL_MS = 24 * HOUR_MS;

/** Emails the confirm link for a pending signup. -> null, or { status, error } to answer with. */
async function sendConfirmLink(email, token) {
  const result = await sendEmail({ to: email, ...confirmEmailEmail({ confirmUrl: `${appUrl()}/verify-email?token=${encodeURIComponent(token)}` }) });
  if (result.sent || result.logged) return null;
  return { status: 502, error: `We couldn't send the confirmation email to ${email}, so the account isn't created yet. Try again later, or continue with Google, GitHub or Slack.` };
}

/** POST /auth/signup - { email, password }. Emails a link; POST /auth/verify-email creates the account. */
router.post("/signup", signupLimit, async (req, res) => {
  const { password } = req.body || {};
  const inputError = credentialsError(req.body?.email, password);
  if (inputError) {
    return res.status(400).json({ error: inputError });
  }
  const email = normalizeEmail(req.body.email);
  const passwordError = newPasswordError(password);
  if (passwordError) return res.status(400).json({ error: passwordError });
  const addressError = await emailAddressProblem(email);
  if (addressError) return res.status(400).json({ error: addressError });

  if (await findUserByEmail(email)) {
    return res.status(400).json({ error: "An account with this email already exists. Log in instead." });
  }
  if (tooManyEmails(email)) return res.status(429).json({ error: TOO_MANY_EMAILS });

  const { token, tokenHash } = newLinkToken();
  const pending = { passwordHash: await bcrypt.hash(password, 10), tokenHash, expiresAt: new Date(Date.now() + CONFIRM_TTL_MS) };
  await prisma.pendingSignup.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  // Signing up again replaces the earlier try: its password and its link stop counting.
  await prisma.pendingSignup.upsert({ where: { email }, create: { email, ...pending }, update: pending });

  const failure = await sendConfirmLink(email, token);
  if (failure) return res.status(failure.status).json({ error: failure.error });
  res.status(202).json({ confirmationSent: true, email });
});

/** POST /auth/resend-verification - { email }. A new link for a signup that isn't confirmed yet. */
router.post("/resend-verification", resetLimit, async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const pending = email && (await prisma.pendingSignup.findUnique({ where: { email } }));
  if (!pending) return res.status(404).json({ error: "There's no signup waiting for this email. Sign up again, or log in if you already confirmed it." });
  if (tooManyEmails(email)) return res.status(429).json({ error: TOO_MANY_EMAILS });

  const { token, tokenHash } = newLinkToken();
  await prisma.pendingSignup.update({ where: { email }, data: { tokenHash, expiresAt: new Date(Date.now() + CONFIRM_TTL_MS) } });
  const failure = await sendConfirmLink(email, token);
  if (failure) return res.status(failure.status).json({ error: failure.error });
  res.json({ confirmationSent: true, email });
});

/**
 * POST /auth/verify-email - { token, password }. Creates the account and signs this browser in.
 * The link proves the inbox, the password proves it's the person who signed up: without it,
 * someone could sign up with another person's address and share the account once they click.
 */
router.post("/verify-email", async (req, res) => {
  const { token, password } = req.body || {};
  const pending = typeof token === "string" && token ? await prisma.pendingSignup.findUnique({ where: { tokenHash: hashToken(token) } }) : null;
  if (!pending || pending.expiresAt.getTime() < Date.now()) {
    return res.status(400).json({ error: "This link has expired or was already used. If you confirmed already, just log in; otherwise sign up again." });
  }
  if (typeof password !== "string" || !password) {
    return res.status(400).json({ code: "wrong_password", error: "Enter the password you signed up with." });
  }
  if (!(await bcrypt.compare(password, pending.passwordHash))) {
    return res.status(400).json({ code: "wrong_password", error: "That isn't the password this signup was made with. Try again, or sign up again to choose a new one." });
  }
  try {
    const [user] = await prisma.$transaction([
      prisma.user.create({ data: { email: pending.email, password: pending.passwordHash, emailVerifiedAt: new Date() } }),
      prisma.pendingSignup.delete({ where: { id: pending.id } }),
    ]);
    res.status(201).json({ token: signSessionToken(user.id, user.tokenVersion ?? 0), user: { id: user.id, email: user.email } });
  } catch (err) {
    if (err.code !== "P2002") throw err;
    // Meanwhile created another way (e.g. with Google).
    res.status(400).json({ error: "This email already has an account. Log in instead." });
  }
});

// ── Continue with Google / GitHub / Slack (lib/signInProviders.js) ──

/** GET /auth/providers - which of them this server is set up for. */
router.get("/providers", (req, res) => res.json({ providers: configuredProviders() }));

/** GET /auth/sign-in/:provider?challenge= - opened as a page; goes on to the provider. */
router.get("/sign-in/:provider", (req, res) => res.redirect(startUrl(req.params.provider, req.query.challenge)));

/** POST /auth/exchange - { code, verifier } from the browser that started. -> a login token. */
router.post("/exchange", async (req, res) => {
  const session = await exchangeCode(req.body?.code, req.body?.verifier);
  if (!session) return res.status(400).json({ error: "This sign-in expired. Please try again." });
  res.json(session);
});

router.post("/login", async (req, res) => {
  const { password } = req.body || {};
  const inputError = credentialsError(req.body?.email, password);
  if (inputError) {
    return res.status(400).json({ error: inputError });
  }
  const email = normalizeEmail(req.body.email);

  const waitSeconds = lockedForSeconds(email);
  if (waitSeconds > 0) {
    res.set("Retry-After", String(waitSeconds));
    return res.status(429).json({ error: `Too many failed login attempts. Try again in ${Math.ceil(waitSeconds / 60)} minutes.` });
  }

  const user = await findUserByEmail(email);
  if (!(await passwordMatches(password, user))) {
    // Right password, but the emailed link hasn't been opened: say so and offer a new one.
    const pending = user ? null : await prisma.pendingSignup.findUnique({ where: { email } });
    if (pending && (await bcrypt.compare(password, pending.passwordHash))) {
      return res.status(403).json({ code: "email_unconfirmed", error: "Confirm your email first: open the link we sent you." });
    }
    recordFailure(email);
    if (user && !user.password) {
      return res.status(401).json({ error: "This account has no password. Continue with Google, GitHub or Slack, or set one with \"Forgot password?\"." });
    }
    return res.status(401).json({ error: WRONG_LOGIN });
  }
  clearFailures(email);

  const token = signSessionToken(user.id, user.tokenVersion ?? 0);

  res.status(200).json({ token, user: { id: user.id, email: user.email } });
});

// ── Live demo ──

/**
 * POST /auth/demo - "Try the live demo": signs the visitor into a fresh demo account with
 * working Flows and run history (see lib/demoAccount.js). Expired demo accounts are removed
 * first; a daily cap keeps the demo from being abused.
 */
router.post("/demo", demoLimit, async (req, res) => {
  await cleanupExpiredDemos(prisma);
  if (await demoLimitReached(prisma)) {
    return res.status(429).json({ error: "The live demo is busy right now. Create a free account instead; it takes a few seconds." });
  }
  // Loaded here, not at the top: the queue opens a Redis connection, which the other auth
  // routes (and their tests) don't need.
  const { zapExecutionQueue } = require("../Queue");
  const { createAndQueueRun } = require("../../../worker/src/runQueue");
  const user = await createDemoAccount(prisma, zapExecutionQueue, createAndQueueRun);
  res.status(201).json({ token: signSessionToken(user.id, user.tokenVersion ?? 0), user: { id: user.id, email: user.email } });
});

// ── The signed-in account (Settings) ──

/** GET /auth/me - the signed-in account. */
router.get("/me", requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.userId } });
  if (!user) return res.status(404).json({ error: "Account not found." });
  res.json({ user: publicUser(user) });
});

/** PATCH /auth/me - account preferences: { emailAlerts: boolean }. */
router.patch("/me", requireAuth, async (req, res) => {
  const { emailAlerts } = req.body || {};
  if (typeof emailAlerts !== "boolean") return res.status(400).json({ error: "emailAlerts must be true or false." });
  const user = await prisma.user.update({ where: { id: req.userId }, data: { emailAlerts } });
  res.json({ user: publicUser(user) });
});

/**
 * POST /auth/change-password - { currentPassword, newPassword }. Ends every other session
 * (the token version changes) and returns a new token for this one.
 */
router.post("/change-password", requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  const user = await prisma.user.findUnique({ where: { id: req.userId } });
  if (!user) return res.status(404).json({ error: "Account not found." });
  if (!(await passwordMatches(currentPassword, user))) {
    return res.status(400).json({ error: "Your current password is incorrect." });
  }
  const passwordError = newPasswordError(newPassword);
  if (passwordError) return res.status(400).json({ error: passwordError });
  if (newPassword === currentPassword) {
    return res.status(400).json({ error: "Your new password must be different from your current one." });
  }

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { password: await bcrypt.hash(newPassword, 10), tokenVersion: { increment: 1 } },
  });
  res.json({ token: signSessionToken(updated.id, updated.tokenVersion) });
});

/** POST /auth/logout-all - ends every session of this account, including this one. */
router.post("/logout-all", requireAuth, async (req, res) => {
  await prisma.user.update({ where: { id: req.userId }, data: { tokenVersion: { increment: 1 } } });
  res.json({ success: true });
});

/**
 * DELETE /auth/account - { password }, or { email } for an account without one (it signs in
 * with Google, GitHub or Slack). Deletes the account and, through the database's
 * cascades, its Flows (triggers, steps, runs), connected accounts and alerts.
 */
router.delete("/account", requireAuth, async (req, res) => {
  const { password, email } = req.body || {};
  const user = await prisma.user.findUnique({ where: { id: req.userId } });
  if (!user) return res.status(404).json({ error: "Account not found." });
  if (!user.password && normalizeEmail(email) !== normalizeEmail(user.email)) {
    return res.status(400).json({ error: "That isn't this account's email, so the account wasn't deleted." });
  }
  if (user.password && !(await passwordMatches(password, user))) {
    return res.status(400).json({ error: "That password is incorrect, so the account wasn't deleted." });
  }
  await prisma.user.delete({ where: { id: user.id } });
  res.json({ success: true });
});

// ── Forgot / reset password ──

const RESET_TTL_MS = HOUR_MS;

/**
 * POST /auth/forgot-password - { email }. Emails a one-hour reset link, and says plainly when
 * it didn't: no such account, a signup that was never confirmed, or an email that couldn't be
 * sent. (This does tell whether an address has an account, as signing up does; the per-IP
 * limit keeps it from being used to check long lists.)
 */
router.post("/forgot-password", resetLimit, async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const found = email ? await findUserByEmail(email) : null;
  const user = found && !isDemoEmail(found.email) ? found : null;
  if (!user) {
    const addressError = await emailAddressProblem(email);
    if (addressError) return res.status(400).json({ error: addressError });
    if (await prisma.pendingSignup.findUnique({ where: { email } })) {
      return res.status(403).json({ code: "email_unconfirmed", error: "This email was never confirmed, so there's no account to reset yet. Open the link we sent when you signed up." });
    }
    return res.status(404).json({ code: "no_account", error: "There's no Flowline account with this email. Check for a typo, or sign up." });
  }
  if (tooManyEmails(email)) return res.status(429).json({ error: TOO_MANY_EMAILS });

  const { token, tokenHash } = newLinkToken();
  await prisma.passwordResetToken.create({
    data: { userId: user.id, tokenHash, expiresAt: new Date(Date.now() + RESET_TTL_MS) },
  });
  const result = await sendEmail({ to: user.email, ...passwordResetEmail({ resetUrl: `${appUrl()}/reset-password?token=${encodeURIComponent(token)}` }) });
  if (!result.sent && !result.logged) {
    return res.status(502).json({ error: "We couldn't send the reset email right now. Please try again later." });
  }
  res.json({ success: true, email: user.email });
});

/**
 * POST /auth/reset-password - { token, password }. Sets the new password, ends every
 * existing session, and signs this browser in.
 */
router.post("/reset-password", async (req, res) => {
  const { token, password } = req.body || {};
  if (typeof token !== "string" || !token) return res.status(400).json({ error: "This reset link is incomplete. Request a new one." });

  const reset = await prisma.passwordResetToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!reset || reset.usedAt || reset.expiresAt.getTime() < Date.now()) {
    return res.status(400).json({ error: "This reset link has expired or was already used. Request a new one." });
  }
  const passwordError = newPasswordError(password);
  if (passwordError) return res.status(400).json({ error: passwordError });

  const [user] = await prisma.$transaction([
    prisma.user.update({
      where: { id: reset.userId },
      // Opening the emailed link also proves the address is theirs.
      data: { password: await bcrypt.hash(password, 10), tokenVersion: { increment: 1 }, emailVerifiedAt: new Date() },
    }),
    // Every outstanding link for this account stops working, not just this one.
    prisma.passwordResetToken.updateMany({ where: { userId: reset.userId, usedAt: null }, data: { usedAt: new Date() } }),
  ]);
  clearFailures(normalizeEmail(user.email));
  res.json({ token: signSessionToken(user.id, user.tokenVersion), user: { id: user.id, email: user.email } });
});

module.exports = router;
module.exports.hashToken = hashToken;
