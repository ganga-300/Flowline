const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const { withEncryptedTokens } = require("./lib/encryptedTokens");

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
  // Keep connections between visits: the default closes them after 10 idle seconds, and
  // opening one to a hosted database takes several round trips.
  idleTimeoutMillis: 5 * 60 * 1000,
  keepAlive: true,
});
// OAuth tokens are encrypted at rest and decrypted on read (see lib/encryptedTokens.js).
const prisma = withEncryptedTokens(new PrismaClient({ adapter }));

module.exports = prisma;
