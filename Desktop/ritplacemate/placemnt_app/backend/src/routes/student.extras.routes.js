// New student-side endpoints for the job-apply flow:
//   - POST /student/jobs/:id/apply              (with extra_fields_response → accepted)
//   - POST /student/jobs/:id/external-click     (status=in_progress)
//   - POST /student/jobs/:id/confirm-applied    (status=accepted)
const { Router } = require("express");
const db = require("../db");
const { authRequired, requireRole, asyncHandler } = require("../middleware");
const { checkBandOfferAvailability } = require("../services/eligibility.service");

const router = Router();

async function ensureApplication(jobId, studentUserId) {
  const { rows } = await db.query(
    `INSERT INTO applications (job_id, student_user_id, current_stage_order, stage_status)
     VALUES ($1, $2, 1, 'in_progress')
     ON CONFLICT (job_id, student_user_id) DO UPDATE SET job_id=EXCLUDED.job_id
     RETURNING *`,
    [jobId, studentUserId]
  );
  return rows[0];
}

// Returns { ok:true } or { ok:false, reason } if the Application stage deadline
// has passed. Stage 1 is always the Application stage (is_application=true).
async function checkApplicationDeadline(jobId) {
  const { rows } = await db.query(`SELECT stages FROM jobs WHERE id=$1`, [jobId]);
  const stages = rows[0]?.stages || [];
  const appStage = stages.find((s) => s.is_application) || stages.find((s) => s.order === 1);
  if (!appStage?.deadline) return { ok: true };
  const dl = new Date(appStage.deadline);
  if (isNaN(dl.getTime())) return { ok: true };
  if (Date.now() > dl.getTime()) {
    return { ok: false, reason: `Application deadline (${dl.toLocaleString()}) has passed.` };
  }
  return { ok: true };
}

router.post("/student/jobs/:id/apply", authRequired, requireRole("student"), asyncHandler(async (req, res) => {
  const jobId = Number(req.params.id);
  const dl = await checkApplicationDeadline(jobId);
  if (!dl.ok) return res.status(400).json({ message: dl.reason });
  const band = await checkBandOfferAvailability(req.user.id, jobId);
  if (!band.ok) return res.status(400).json({ message: band.reason });
  const app = await ensureApplication(jobId, req.user.id);
  await db.query(
    `UPDATE applications
       SET extra_fields_response = $1::jsonb,
           stage_status = 'accepted'
     WHERE id = $2`,
    [JSON.stringify(req.body?.extraFields || {}), app.id]
  );
  await db.query(`UPDATE jobs SET last_activity_at=NOW() WHERE id=$1`, [jobId]);
  res.json({ ok: true, application_id: app.id });
}));

router.post("/student/jobs/:id/external-click", authRequired, requireRole("student"), asyncHandler(async (req, res) => {
  const jobId = Number(req.params.id);
  const dl = await checkApplicationDeadline(jobId);
  if (!dl.ok) return res.status(400).json({ message: dl.reason });
  const app = await ensureApplication(jobId, req.user.id);
  await db.query(
    `UPDATE applications SET external_click_at = NOW(), stage_status='in_progress' WHERE id=$1`,
    [app.id]
  );
  res.json({ ok: true });
}));

router.post("/student/jobs/:id/confirm-applied", authRequired, requireRole("student"), asyncHandler(async (req, res) => {
  const jobId = Number(req.params.id);
  const dl = await checkApplicationDeadline(jobId);
  if (!dl.ok) return res.status(400).json({ message: dl.reason });
  const app = await ensureApplication(jobId, req.user.id);
  await db.query(
    `UPDATE applications SET external_confirm_at=NOW(), stage_status='accepted' WHERE id=$1`,
    [app.id]
  );
  await db.query(`UPDATE jobs SET last_activity_at=NOW() WHERE id=$1`, [jobId]);
  res.json({ ok: true });
}));

// Job list visible to students (published jobs they may be eligible for; client decides display)
router.get("/student/jobs-v2", authRequired, requireRole("student"), asyncHandler(async (req, res) => {
  const { rows } = await db.query(
    `SELECT j.id, j.title, j.description, j.jd_full, j.ctc_lpa, j.location, j.stages, j.extra_fields,
            j.apply_mode, j.external_url, c.company_name,
            a.stage_status, a.current_stage_order
       FROM jobs j
       JOIN companies c ON c.user_id = j.company_user_id
       LEFT JOIN applications a ON a.job_id = j.id AND a.student_user_id = $1
      WHERE j.status='published'
      ORDER BY j.published_at DESC NULLS LAST`,
    [req.user.id]
  );
  res.json(rows);
}));

module.exports = router;
