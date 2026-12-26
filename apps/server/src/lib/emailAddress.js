/**
 * Is this an address Flowline can really send to? The format is checked first, then DNS: a
 * domain that doesn't exist or takes no mail ("ana@gmial.con") is refused before anything is
 * sent. Whether the mailbox itself exists only its owner can prove, by opening the link we
 * email (see routes/auth.js).
 */
const { Resolver } = require("dns").promises;

const EMAIL_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/i;
// A DNS server that doesn't answer within a second is skipped for the next one configured.
const mailResolver = new Resolver({ timeout: 1000, tries: 1 });
const LOOKUP_TIMEOUT_MS = 5000;
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map(); // domain -> { ok, until }

// Emails are stored trimmed and lower-cased, so "Ana@X.com" and "ana@x.com" are one account.
const normalizeEmail = (email) => (typeof email === "string" ? email.trim().toLowerCase() : "");

function isEmailFormat(email) {
  const [local = ""] = email.split("@");
  return email.length <= 254 && local.length <= 64 && EMAIL_PATTERN.test(email) && !/^\.|\.\.|\.@/.test(email);
}

const withTimeout = (promise) => {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("DNS lookup timed out"), { code: "ETIMEOUT" })), LOOKUP_TIMEOUT_MS);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
};
const NOT_THERE = new Set(["ENOTFOUND", "ENODATA"]);

/** False only when DNS clearly says so; a DNS problem on our side never blocks anyone. */
async function domainTakesMail(domain, resolver = mailResolver) {
  const known = cache.get(domain);
  if (known && known.until > Date.now()) return known.ok;
  const answer = await (async () => {
    try {
      const mx = await withTimeout(resolver.resolveMx(domain));
      // A single "." record is how a domain says it takes no mail (RFC 7505).
      if (mx.length > 0) return mx.some((r) => r.exchange && r.exchange !== ".");
    } catch (err) {
      if (err.code === "ENOTFOUND") return false;
      if (err.code !== "ENODATA") {
        console.warn(`[email] couldn't look up mail servers for ${domain} (${err.code}); accepting the address`);
        return null;
      }
    }
    // Without MX records, mail goes to the domain's own address, if it has one.
    try {
      return (await withTimeout(resolver.resolve4(domain))).length > 0;
    } catch (err) {
      return NOT_THERE.has(err.code) ? false : null;
    }
  })();
  if (answer === null) return true;
  if (cache.size > 5000) cache.clear();
  cache.set(domain, { ok: answer, until: Date.now() + CACHE_MS });
  return answer;
}

/** What's wrong with the address, in words for the user, or null. */
async function emailAddressProblem(email, resolver) {
  if (!isEmailFormat(email)) return "Enter a valid email address, like you@example.com.";
  const domain = email.split("@")[1];
  if (!(await domainTakesMail(domain, resolver))) return `"${domain}" can't receive email. Check the address for a typo.`;
  return null;
}

module.exports = { mailResolver, normalizeEmail, isEmailFormat, domainTakesMail, emailAddressProblem };
