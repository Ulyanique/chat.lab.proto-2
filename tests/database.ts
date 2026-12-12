// Load before importing app modules: never run the suite on the default .env database.
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("Set TEST_DATABASE_URL to a dedicated PostgreSQL database (see README).");
process.env.DATABASE_URL = testUrl;
