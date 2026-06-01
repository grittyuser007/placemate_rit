const { Router } = require("express");
const db = require("../db");
const { authRequired, requireRole } = require("../middleware");
const stageService = require("../services/stage.service");

const router = Router();

router.get("/company/profile", authRequired, requireRole("company"), async (req, res) => {
  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, u.role, c.company_name, c.description
     FROM users u JOIN companies c ON c.user_id = u.id WHERE u.id = $1`,
    [req.user.id]
  );
  if (!rows.length) return res.status(404).json({ message: "Company profile not found" });
  res.json(rows[0]);
});

router.put("/company/profile", authRequired, requireRole("company"), async (req, res) => {
  const { name, companyName, description } = req.body;
  if (!name || !companyName) {
    return res.status(400).json({ message: "name and companyName are required" });
  }
  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`UPDATE users SET name = $1 WHERE id = $2`, [name, req.user.id]);
    await client.query(
      `UPDATE companies SET company_name = $1, description = $2 WHERE user_id = $3`,
      [companyName, description || "", req.user.id]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, u.role, c.company_name, c.description
     FROM users u JOIN companies c ON c.user_id = u.id WHERE u.id = $1`,
    [req.user.id]
  );
  res.json(rows[0]);
});

// Company sees only their own published / draft jobs
router.get("/company/jobs", authRequired, requireRole("company"), async (req, res) => {
  const { rows } = await db.query(
    `SELECT id, title, description, jd_full, location, min_cgpa, ctc_lpa,
            branch_filter, eligible_batches, required_skills, stages, extra_fields,
            apply_mode, external_url, accepted_message, status, published_at,
            last_activity_at, final_stage_done, created_at
     FROM jobs WHERE company_user_id = $1 ORDER BY created_at DESC`,
    [req.user.id]
  );
  res.json(rows);
});

// Per-stage applicant view for a company's job
router.get("/company/jobs/:id/applications", authRequired, requireRole("company"), async (req, res) => {
  const jobId = Number(req.params.id);
  const { rows: jobRows } = await db.query(
    `SELECT id, stages FROM jobs WHERE id = $1 AND company_user_id = $2`,
    [jobId, req.user.id]
  );
  if (!jobRows.length) return res.status(404).json({ message: "Job not found for this company" });

  const { rows } = await db.query(
    `SELECT a.id, a.student_user_id AS user_id, a.current_stage_order, a.stage_status,
            a.extra_fields_response, a.created_at,
            u.name, u.email, s.usn, s.branch, s.cgpa, s.skills, s.batch,
            COALESCE((
              SELECT json_agg(json_build_object(
                'stage_order', h.stage_order,
                'stage_name',  h.stage_name,
                'status',      h.status,
                'note',        h.note,
                'changed_at',  h.changed_at
              ) ORDER BY h.stage_order ASC, h.changed_at ASC)
              FROM application_stage_history h WHERE h.application_id = a.id
            ), '[]'::json) AS history
     FROM applications a
     JOIN users u ON u.id = a.student_user_id
     LEFT JOIN students s ON s.user_id = u.id
     WHERE a.job_id = $1
     ORDER BY a.current_stage_order DESC, a.created_at DESC`,
    [jobId]
  );
  res.json({ stages: jobRows[0].stages || [], applications: rows });
});

// ---------- Company stage actions ----------
async function ensureJobOwnership(jobId, companyUserId) {
  const { rows } = await db.query(
    `SELECT id FROM jobs WHERE id=$1 AND company_user_id=$2`,
    [jobId, companyUserId]
  );
  return rows.length > 0;
}

router.post("/company/jobs/:id/stages/:order/qualify", authRequired, requireRole("company"), async (req, res) => {
  const jobId = Number(req.params.id);
  if (!(await ensureJobOwnership(jobId, req.user.id))) return res.status(404).json({ message: "Job not found" });
  const studentIds = (req.body?.studentUserIds || []).map(Number).filter(Boolean);
  await stageService.qualifyStudents(jobId, Number(req.params.order), studentIds, req.user.id, { note: req.body?.note });
  res.json({ ok: true, qualified: studentIds.length });
});

router.post("/company/jobs/:id/stages/:order/reject", authRequired, requireRole("company"), async (req, res) => {
  const jobId = Number(req.params.id);
  if (!(await ensureJobOwnership(jobId, req.user.id))) return res.status(404).json({ message: "Job not found" });
  const studentIds = (req.body?.studentUserIds || []).map(Number).filter(Boolean);
  await stageService.rejectStudents(jobId, Number(req.params.order), studentIds, req.user.id, { note: req.body?.note });
  res.json({ ok: true, rejected: studentIds.length });
});

router.post("/company/jobs/:id/stages/:order/advance", authRequired, requireRole("company"), async (req, res) => {
  const jobId = Number(req.params.id);
  if (!(await ensureJobOwnership(jobId, req.user.id))) return res.status(404).json({ message: "Job not found" });
  const out = await stageService.advanceToNextStage(jobId, Number(req.params.order), req.user.id, { nextDate: req.body?.nextDate });
  res.json(out);
});

router.post("/company/jobs/:id/stages/:order/bulk-qualify", authRequired, requireRole("company"), async (req, res) => {
  const jobId = Number(req.params.id);
  if (!(await ensureJobOwnership(jobId, req.user.id))) return res.status(404).json({ message: "Job not found" });
  const identifiers = Array.isArray(req.body?.identifiers) ? req.body.identifiers : [];
  const out = await stageService.bulkQualifyAndRejectRest(
    jobId, Number(req.params.order), identifiers, req.user.id,
    { note: req.body?.note, rejectNote: req.body?.rejectNote }
  );
  res.json(out);
});

router.get("/company/results", authRequired, requireRole("company"), async (req, res) => {
  const { rows } = await db.query(
    `SELECT * FROM results WHERE published_by = $1 ORDER BY created_at DESC`,
    [req.user.id]
  );
  res.json(rows);
});

router.post("/company/results", authRequired, requireRole("company"), async (req, res) => {
  const { title, type, content } = req.body;
  const safeType = type === "shortlist" ? "shortlist" : "result";
  if (!title || !content) return res.status(400).json({ message: "title and content are required" });

  const { rows } = await db.query(
    `INSERT INTO results (title, type, content, published_by) VALUES ($1, $2, $3, $4) RETURNING *`,
    [title, safeType, content, req.user.id]
  );
  res.status(201).json(rows[0]);
});

module.exports = router;
