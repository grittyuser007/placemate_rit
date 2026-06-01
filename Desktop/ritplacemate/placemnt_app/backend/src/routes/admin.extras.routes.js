// New admin endpoints layered on top of admin.routes.js:
//   - POST /admin/students/bulk-csv  (CSV body, text/plain or application/json {csv})
//   - POST /admin/conclude-session   (archive current session, reset placement_status)
const { Router } = require("express");
const bcrypt = require("bcryptjs");
const db = require("../db");
const { authRequired, requireRole, asyncHandler } = require("../middleware");
const { parseStudentsCSV } = require("../utils/csvImport");

const router = Router();

router.post("/admin/students/bulk-csv", authRequired, requireRole("admin", "placement_dept"),
  asyncHandler(async (req, res) => {
    const csv = typeof req.body === "string" ? req.body : (req.body?.csv || "");
    if (!csv) return res.status(400).json({ message: "CSV body required" });
    const { rows, errors } = parseStudentsCSV(csv);
    if (errors.length) return res.status(400).json({ errors });

    const summary = { created: 0, updated: 0, skipped: 0, errors: [] };
    for (const r of rows) {
      try {
        // ensure user
        const { rows: existing } = await db.query(`SELECT id FROM users WHERE email=$1`, [r.email]);
        let userId = existing[0]?.id;
        if (!userId) {
          const tempPwd = Math.random().toString(36).slice(2, 10);
          const hash = await bcrypt.hash(tempPwd, 10);
          const { rows: ins } = await db.query(
            `INSERT INTO users (email, password_hash, role, name, must_change_password)
             VALUES ($1,$2,'student',$3,true) RETURNING id`,
            [r.email, hash, r.name]
          );
          userId = ins[0].id;
          summary.created++;
        } else {
          summary.updated++;
        }
        await db.query(
          `INSERT INTO students (user_id, usn, branch, cgpa, tenth_percent, twelfth_percent, skills, certifications, resume_link, batch)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (user_id) DO UPDATE SET
             usn = COALESCE(EXCLUDED.usn, students.usn),
             branch = COALESCE(EXCLUDED.branch, students.branch),
             cgpa = COALESCE(EXCLUDED.cgpa, students.cgpa),
             tenth_percent = COALESCE(EXCLUDED.tenth_percent, students.tenth_percent),
             twelfth_percent = COALESCE(EXCLUDED.twelfth_percent, students.twelfth_percent),
             skills = COALESCE(EXCLUDED.skills, students.skills),
             certifications = COALESCE(EXCLUDED.certifications, students.certifications),
             resume_link = COALESCE(EXCLUDED.resume_link, students.resume_link),
             batch = COALESCE(EXCLUDED.batch, students.batch)`,
          [userId, r.usn || null, r.branch || null, r.cgpa || null,
           r.tenth_percent || null, r.twelfth_percent || null,
           r.skills || null, r.certifications || null, r.resume_link || null, r.batch || null]
        );
      } catch (e) {
        summary.errors.push({ email: r.email, error: e.message });
        summary.skipped++;
      }
    }
    res.json(summary);
  }));

router.post("/admin/conclude-session", authRequired, requireRole("admin"), asyncHandler(async (_req, res) => {
  // Snapshot stats, mark current session concluded, start fresh session, reset students.
  const stats = require("../services/stats.service");
  const snap = {
    totals: await stats.totals(),
    branch: await stats.placedByBranch(),
    cgpa: await stats.placedByCgpaBucket(),
    band: await stats.placedByBand(),
    byCompany: await stats.placedByCompany(),
  };
  const { rows: active } = await db.query(
    `SELECT id, label FROM academic_sessions WHERE concluded_at IS NULL ORDER BY id LIMIT 1`
  );
  if (active.length) {
    await db.query(
      `UPDATE academic_sessions SET concluded_at=NOW(), stats_snapshot=$1::jsonb WHERE id=$2`,
      [JSON.stringify(snap), active[0].id]
    );
  }
  await db.query(`UPDATE jobs SET status='archived' WHERE status='published'`);
  await db.query(`UPDATE students SET placement_status='unplaced', placed_band=NULL, placed_company_id=NULL`);
  const newLabel = `Session ${new Date().toISOString().slice(0, 10)}`;
  await db.query(`INSERT INTO academic_sessions (label) VALUES ($1)`, [newLabel]);
  res.json({ ok: true, snapshot: snap, new_session: newLabel });
}));

module.exports = router;
