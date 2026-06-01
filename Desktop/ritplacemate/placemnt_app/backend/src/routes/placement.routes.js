const { Router } = require("express");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const db = require("../db");
const { authRequired, requireRole, asyncHandler } = require("../middleware");
const { PLACEMENT_ROLES } = require("../config/constants");
const { eligibleStudentsForJob } = require("../services/eligibility.service");
const stageService = require("../services/stage.service");
const jobsService = require("../services/jobs.service");
const emailService = require("../services/email.service");
const stats = require("../services/stats.service");

const router = Router();

// ---------- Dashboard summary ----------
router.get("/placement/dashboard-summary", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  const [t, branch, cgpa, band, byCompany, visited] = await Promise.all([
    stats.totals(),
    stats.placedByBranch(),
    stats.placedByCgpaBucket(),
    stats.placedByBand(),
    stats.placedByCompany(),
    stats.companiesVisitedLast6Months(),
  ]);
  res.json({ totals: t, branch, cgpa, band, byCompany, visited });
}));

// ---------- New job (placement-side wizard creation) ----------
router.post("/placement/jobs", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const {
    companyUserId, companyName, title, description, jdFull, location, minCgpa, ctcLpa,
    eligibleBranches, branchFilter, requiredSkills, internshipStipend, degreeLevel,
    eligibleBatches, jdDoc, jdDocName, stages, extraFields, applyMode, externalUrl, acceptedMessage,
  } = req.body || {};
  if (!title || !description) {
    return res.status(400).json({ message: "title and description required" });
  }
  if (!companyUserId && !(companyName && String(companyName).trim())) {
    return res.status(400).json({ message: "companyUserId or companyName required" });
  }

  let resolvedCompanyUserId = companyUserId ? Number(companyUserId) : null;
  if (resolvedCompanyUserId) {
    const { rows: cRows } = await db.query(`SELECT user_id FROM companies WHERE user_id=$1`, [resolvedCompanyUserId]);
    if (!cRows.length) return res.status(400).json({ message: "Invalid company" });
  } else {
    const nameTrim = String(companyName).trim();
    const { rows: existing } = await db.query(
      `SELECT user_id FROM companies WHERE LOWER(company_name)=LOWER($1) LIMIT 1`,
      [nameTrim]
    );
    if (existing.length) {
      resolvedCompanyUserId = existing[0].user_id;
    } else {
      const slug = nameTrim.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "company";
      const synthEmail = `placeholder-${slug}-${crypto.randomBytes(3).toString("hex")}@placemate.local`;
      const randHash = await bcrypt.hash(crypto.randomBytes(16).toString("hex"), 10);
      const client = await db.pool.connect();
      try {
        await client.query("BEGIN");
        const { rows: uRows } = await client.query(
          `INSERT INTO users (name, email, password_hash, role) VALUES ($1,$2,$3,'company') RETURNING id`,
          [nameTrim, synthEmail, randHash]
        );
        const newUserId = uRows[0].id;
        await client.query(
          `INSERT INTO companies (user_id, company_name, description) VALUES ($1,$2,'')`,
          [newUserId, nameTrim]
        );
        await client.query("COMMIT");
        resolvedCompanyUserId = newUserId;
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    }
  }

  // Ensure first stage is "Application"
  let stagesArr = Array.isArray(stages) ? [...stages] : [];
  const hasApp = stagesArr.some((s) => s.order === 1);
  if (!hasApp) stagesArr.unshift({ order: 1, name: "Application", deadline: null, is_application: true });
  stagesArr = stagesArr.map((s, i) => ({ ...s, order: i + 1, is_application: i === 0 }));

  const { rows } = await db.query(
    `INSERT INTO jobs (company_user_id, title, description, jd_full, location, min_cgpa, ctc_lpa,
                       branch_filter, required_skills, internship_stipend,
                       degree_level, eligible_batches, jd_doc, jd_doc_name, stages, extra_fields,
                       apply_mode, external_url, accepted_message, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb,$17,$18,$19,'draft')
     RETURNING *`,
    [
      Number(resolvedCompanyUserId), title, description, jdFull || description, location || "",
      Number(minCgpa) || 0, ctcLpa != null && ctcLpa !== "" ? Number(ctcLpa) : 0,
      JSON.stringify(branchFilter || []),
      requiredSkills || "",
      internshipStipend != null && internshipStipend !== "" ? Number(internshipStipend) : null,
      degreeLevel || "", eligibleBatches || "", jdDoc || null, jdDocName || null,
      JSON.stringify(stagesArr), JSON.stringify(extraFields || []),
      applyMode === "external" ? "external" : "in_app", externalUrl || null,
      acceptedMessage || null,
    ]
  );
  res.status(201).json(rows[0]);
}));

// Publish: sends eligibility emails + schedules reminders
router.post("/placement/jobs/:id/publish", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const result = await jobsService.publishJob(Number(req.params.id), req.user.id);
  res.json(result);
}));

// Companies dashboard list (new)
router.get("/placement/companies-dashboard", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const q = String(req.query.q || "").toLowerCase();
  const stageFilter = req.query.stage ? Number(req.query.stage) : null;
  const { rows } = await db.query(
    `SELECT j.id, j.title, j.published_at, j.last_activity_at, j.stages, j.final_stage_done,
            c.company_name, c.user_id AS company_user_id,
            (SELECT MAX(current_stage_order) FROM applications a WHERE a.job_id=j.id) AS top_stage
       FROM jobs j JOIN companies c ON c.user_id = j.company_user_id
      WHERE j.status='published'
      ORDER BY j.published_at DESC NULLS LAST`
  );
  const filtered = rows.filter((r) => {
    if (q && !(`${r.title} ${r.company_name}`.toLowerCase().includes(q))) return false;
    if (stageFilter && Number(r.top_stage) !== stageFilter) return false;
    return true;
  });
  res.json(filtered);
}));

// Today's priority view
router.get("/placement/today-priority", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  const { rows: settingRows } = await db.query(`SELECT value FROM settings WHERE key='stale_threshold_days'`);
  const stale = Number(settingRows[0]?.value || 10);
  const todayKey = new Date().toISOString().slice(0, 10);
  const { rows: jobs } = await db.query(
    `SELECT j.id, j.title, j.stages, j.last_activity_at, c.company_name
       FROM jobs j JOIN companies c ON c.user_id=j.company_user_id
      WHERE j.status='published' AND j.final_stage_done=false`
  );
  const todayItems = [];
  const staleItems = [];
  for (const j of jobs) {
    for (const s of j.stages || []) {
      if (s.deadline && String(s.deadline).slice(0, 10) === todayKey) {
        todayItems.push({ jobId: j.id, title: j.title, company: j.company_name, stage: s.name, deadline: s.deadline });
      }
    }
    if (j.last_activity_at && (Date.now() - new Date(j.last_activity_at).getTime()) > stale * 24 * 60 * 60 * 1000) {
      staleItems.push({ jobId: j.id, title: j.title, company: j.company_name, last_activity_at: j.last_activity_at });
    }
  }
  res.json({ today: todayItems, stale: staleItems, stale_threshold_days: stale });
}));

// Eligible students preview
router.get("/placement/jobs/:id/eligible-students", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const { rows: jobRows } = await db.query(`SELECT * FROM jobs WHERE id=$1`, [Number(req.params.id)]);
  if (!jobRows.length) return res.status(404).json({ message: "Job not found" });
  const list = await eligibleStudentsForJob(jobRows[0]);
  res.json({ count: list.length, students: list });
}));

// Stage management
router.post("/placement/jobs/:id/stages/:order/qualify", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const studentIds = (req.body?.studentUserIds || []).map(Number).filter(Boolean);
  await stageService.qualifyStudents(Number(req.params.id), Number(req.params.order), studentIds, req.user.id, { note: req.body?.note });
  res.json({ ok: true, qualified: studentIds.length });
}));

router.post("/placement/jobs/:id/stages/:order/reject", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const studentIds = (req.body?.studentUserIds || []).map(Number).filter(Boolean);
  await stageService.rejectStudents(Number(req.params.id), Number(req.params.order), studentIds, req.user.id, { note: req.body?.note });
  res.json({ ok: true, rejected: studentIds.length });
}));

router.post("/placement/jobs/:id/stages/:order/advance", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const out = await stageService.advanceToNextStage(Number(req.params.id), Number(req.params.order), req.user.id, { nextDate: req.body?.nextDate });
  res.json(out);
}));

router.post("/placement/jobs/:id/stages/:order/bulk-qualify", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const identifiers = Array.isArray(req.body?.identifiers) ? req.body.identifiers : [];
  const out = await stageService.bulkQualifyAndRejectRest(
    Number(req.params.id), Number(req.params.order), identifiers, req.user.id,
    { note: req.body?.note, rejectNote: req.body?.rejectNote }
  );
  res.json(out);
}));

// Job's per-stage student list
router.get("/placement/jobs/:id/applications", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const { rows } = await db.query(
    `SELECT a.id, a.current_stage_order, a.stage_status, a.extra_fields_response,
            a.external_click_at, a.external_confirm_at, a.created_at,
            u.id AS user_id, u.name, u.email,
            s.usn, s.branch, s.cgpa, s.batch, s.degree_level,
            s.tenth_percent, s.twelfth_percent, s.skills, s.certifications,
            s.resume_link, s.projects, s.placement_status, s.placed_band,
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
      WHERE a.job_id=$1
      ORDER BY a.current_stage_order DESC, u.name ASC`,
    [Number(req.params.id)]
  );
  res.json(rows);
}));

// Job by id (used by dashboard detail page)
router.get("/placement/jobs/:id", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const { rows } = await db.query(
    `SELECT j.*, c.company_name FROM jobs j JOIN companies c ON c.user_id=j.company_user_id WHERE j.id=$1`,
    [Number(req.params.id)]
  );
  if (!rows.length) return res.status(404).json({ message: "Job not found" });
  res.json(rows[0]);
}));

// Group mail facets: branches/batches/companies/jobs+stages for autofill UI
router.get("/placement/group-mail/facets", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  const [branches, batches, companies, jobs] = await Promise.all([
    db.query(`SELECT DISTINCT branch FROM students WHERE branch IS NOT NULL AND branch <> '' ORDER BY branch`),
    db.query(`SELECT DISTINCT batch  FROM students WHERE batch  IS NOT NULL AND batch  <> '' ORDER BY batch`),
    db.query(`SELECT user_id, company_name FROM companies ORDER BY company_name`),
    db.query(`SELECT j.id, j.title, j.stages, c.user_id AS company_user_id, c.company_name
                FROM jobs j JOIN companies c ON c.user_id = j.company_user_id
               WHERE j.status='published'
               ORDER BY c.company_name, j.title`),
  ]);
  res.json({
    branches: branches.rows.map((r) => r.branch),
    batches:  batches.rows.map((r) => r.batch),
    companies: companies.rows,
    jobs: jobs.rows,
  });
}));

// Group mail
router.post("/placement/group-mail", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const { branch, batch, minCgpa, maxCgpa, status, company, jobId, stageOrder, subject, html } = req.body || {};
  const params = [];
  const where = ["u.role='student'"];
  if (branch) { params.push(branch); where.push(`s.branch = $${params.length}`); }
  if (batch)  { params.push(batch);  where.push(`s.batch = $${params.length}`); }
  if (minCgpa != null && minCgpa !== "") { params.push(Number(minCgpa)); where.push(`COALESCE(s.cgpa,0) >= $${params.length}`); }
  if (maxCgpa != null && maxCgpa !== "") { params.push(Number(maxCgpa)); where.push(`COALESCE(s.cgpa,0) <= $${params.length}`); }
  if (status) { params.push(status); where.push(`s.placement_status = $${params.length}`); }

  // Job + stage filter is the most precise; falls back to company-name filter.
  if (jobId) {
    params.push(Number(jobId));
    const jobIdx = params.length;
    if (stageOrder != null && stageOrder !== "") {
      params.push(Number(stageOrder));
      where.push(`EXISTS (SELECT 1 FROM applications a WHERE a.student_user_id=u.id AND a.job_id=$${jobIdx} AND a.current_stage_order=$${params.length})`);
    } else {
      where.push(`EXISTS (SELECT 1 FROM applications a WHERE a.student_user_id=u.id AND a.job_id=$${jobIdx})`);
    }
  } else if (company) {
    params.push(company);
    where.push(`EXISTS (SELECT 1 FROM companies c JOIN jobs j ON j.company_user_id=c.user_id
                       JOIN applications a ON a.job_id=j.id AND a.student_user_id=u.id
                       WHERE LOWER(c.company_name) = LOWER($${params.length}))`);
  }
  const { rows } = await db.query(
    `SELECT u.email, u.name FROM users u JOIN students s ON s.user_id=u.id WHERE ${where.join(" AND ")}`,
    params
  );
  if (!subject || !html) return res.json({ preview: rows.length, recipients: rows });
  await emailService.sendGroupMail({ recipients: rows, subject, html, senderUserId: req.user.id });
  res.json({ sent: rows.length });
}));

// Public-feedback list (kept)
router.get("/placement/public-feedback", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT id, author_name, email, batch, company, placement_rating, app_rating,
            placement_feedback, app_feedback, created_at
       FROM public_feedback ORDER BY created_at DESC`
  );
  res.json(rows);
}));

// Verifications (kept)
router.get("/placement/verifications", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, s.branch, s.cgpa, s.verification_status, s.verification_notes
       FROM users u JOIN students s ON u.id = s.user_id
      ORDER BY CASE s.verification_status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, u.name ASC`
  );
  res.json(rows);
}));

router.put("/placement/verifications/:studentId", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const { action, notes } = req.body || {};
  if (!["approve", "reject"].includes(action)) return res.status(400).json({ message: "invalid action" });
  const newStatus = action === "approve" ? "approved" : "rejected";
  const { rowCount } = await db.query(
    `UPDATE students SET verification_status=$1, verification_notes=$2 WHERE user_id=$3`,
    [newStatus, notes || "", Number(req.params.studentId)]
  );
  if (!rowCount) return res.status(404).json({ message: "Student not found" });
  res.json({ message: `Student profile ${newStatus}.` });
}));

module.exports = router;
