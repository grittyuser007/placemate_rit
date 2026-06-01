require("dns").setDefaultResultOrder("ipv4first");
require("dotenv").config({ path: require("path").resolve(__dirname, "..", ".env") });
const db = require("./db");
const { app } = require("./app");
const { runMigrations } = require("./migrations/startup");
const { PORT } = require("./config/constants");
const { getSafeDbTarget } = require("./utils/logging");
const scheduler = require("./utils/scheduler");

async function startServer() {
  const target = getSafeDbTarget(process.env.DATABASE_URL);
  console.log(`[DB] Connecting to ${target}`);

  try {
    const info = await db.checkConnection();
    console.log(`[DB] Connected successfully at ${info.now}`);
    await runMigrations();
  } catch (err) {
    console.error(`[DB] Connection failed:`, {
      message: err.message,
      code: err.code,
      errno: err.errno,
      address: err.address,
      port: err.port,
      name: err.name,
      stack: err.stack,
    });
  }

  app.listen(PORT, () => {
    console.log(`Placemate backend running on port ${PORT}`);
    scheduler.start();
  });
}

if (process.env.NODE_ENV !== "test") {
  startServer();
}

module.exports = { app, startServer };
