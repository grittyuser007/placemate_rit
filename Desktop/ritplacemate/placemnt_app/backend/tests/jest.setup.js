afterAll(async () => {
  try {
    const db = require("../src/db");
    if (db?.pool && typeof db.pool.end === "function") {
      await db.pool.end();
    }
  } catch (_err) {
    // Best-effort shutdown for test process cleanup.
  }
});
