const { Pool, neonConfig } = require("@neondatabase/serverless");
const ws = require("ws");

neonConfig.webSocketConstructor = ws;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

pool.on("error", (err) => {
  console.error("[DB] Unexpected pool error:", err.message);
});

async function checkConnection() {
  const client = await pool.connect();
  try {
    const { rows } = await client.query("SELECT NOW() AS now");
    return rows[0];
  } finally {
    client.release();
  }
}

module.exports = {
  query: (text, params) => pool.query(text, params),
  checkConnection,
  pool,
};
