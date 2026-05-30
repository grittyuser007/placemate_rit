require("dotenv").config({ path: require("path").resolve(__dirname, "..", ".env") });
const { Pool } = require("pg");

const url = process.env.DATABASE_URL;
console.log("DATABASE_URL:", url ? url.replace(/:[^:@]+@/, ":***@") : "(not set)");

if (!url) {
  console.error("No DATABASE_URL found in backend/.env");
  process.exit(1);
}

const pool = new Pool({
  connectionString: url,
  connectionTimeoutMillis: 15000,
});

console.log("Attempting connection (15s timeout)...");

pool.query("SELECT NOW() AS now")
  .then((res) => {
    console.log("SUCCESS — connected at:", res.rows[0].now);
    pool.end();
  })
  .catch((err) => {
    console.error("FAILED:", err.message);
    console.error("Code:", err.code);
    pool.end();
    process.exit(1);
  });
