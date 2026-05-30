require("dotenv").config({ path: require("path").resolve(__dirname, "..", ".env") });
const db = require("./db");
const { app } = require("./app");
const { runMigrations } = require("./migrations/startup");
const { PORT } = require("./config/constants");
const { getSafeDbTarget } = require("./utils/logging");

async function startServer() {
  const target = getSafeDbTarget(process.env.DATABASE_URL);
  console.log(`[DB] Connecting to ${target}`);

  try {
    const info = await db.checkConnection();
    console.log(`[DB] Connected successfully at ${info.now}`);
    await runMigrations();
  } catch (err) {
    console.error(`[DB] Initial connection failed (will retry on first request):`, err.message || err);
  }

  app.listen(PORT, () => {
    console.log(`Placemate backend running on port ${PORT}`);
  });
}

if (process.env.NODE_ENV !== "test") {
  startServer();
}

module.exports = { app, startServer };
