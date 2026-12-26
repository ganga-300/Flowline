require("dotenv").config();
const { checkEnv, allowedOrigins } = require("./config");
try {
  checkEnv("server");
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const express = require("express");
const cors = require("cors");
const zapsRouter = require("./routes/zaps");
const authRouter = require("./routes/auth");
const webhooksRouter = require("./routes/webhooks");
const connectionsRouter = require("./routes/connections");
const testStepRouter = require("./routes/testStep");
const alertsRouter = require("./routes/alerts");
const optionsRouter = require("./routes/options");
const runsRouter = require("./routes/runs");
const draftsRouter = require("./routes/drafts");
const { notFoundHandler, jsonErrorHandler } = require("./middleware/errors");
const securityHeaders = require("./middleware/securityHeaders");
const { trustProxySetting } = require("./lib/ipLimiter");

const app = express();
app.disable("x-powered-by");
// Behind Render's proxy the visitor's address is in X-Forwarded-For; per-IP limits need it.
app.set("trust proxy", trustProxySetting());
app.use(securityHeaders());

// Only the Flowline frontend(s) in FRONTEND_URL may call the API from a browser.
// Requests without an Origin (webhooks, curl, health checks) aren't affected.
const origins = allowedOrigins();
// maxAge: browsers ask permission (OPTIONS) before calls from another domain; remembering the
// answer for 2 hours (Chrome's limit) saves a round trip on almost every request.
app.use(cors({ origin: (origin, cb) => cb(null, !origin || origins.includes(origin)), maxAge: 7200 }));
app.use(express.json());

app.use("/auth", authRouter);
app.use("/webhooks", webhooksRouter);
app.use("/zaps/test-step", testStepRouter);
app.use("/zaps", zapsRouter);
app.use("/connections", optionsRouter);
app.use("/connections", connectionsRouter);
app.use("/alerts", alertsRouter);
app.use("/runs", runsRouter);
app.use("/drafts", draftsRouter);

app.get("/health", (req, res) => res.json({ status: "ok" }));

app.use(notFoundHandler);
app.use(jsonErrorHandler);

const PORT = Number(process.env.PORT) || 4000;
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});