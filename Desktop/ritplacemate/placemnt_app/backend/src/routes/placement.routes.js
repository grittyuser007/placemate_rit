const { Router } = require("express");
const db = require("../db");
const { authRequired, requireRole, asyncHandler } = require("../middleware");
const { PLACEMENT_ROLES } = require("../config/constants");
const { sendMail, getNodemailer } = require("../utils/email");
const { runClaudeInterviewer } = require("../utils/python");
const { enrichAssessmentQuestionsWithClaude } = require("../services/interview.service");

const router = Router();

// GET /placement/model-performance
router.get("/placement/model-performance", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  const [matchDistRows, matchSummaryRow, recoRows, analysisRows, assessmentRow, calibrationRows, placementRows] = await Promise.all([
    db.query(
      `SELECT bucket, COUNT(*)::int AS count FROM (
         SELECT CASE
           WHEN match_percent < 20 THEN '0-19'
           WHEN match_percent < 40 THEN '20-39'
           WHEN match_percent < 60 THEN '40-59'
           WHEN match_percent < 80 THEN '60-79'
           ELSE '80-100' END AS bucket
         FROM semantic_job_matches
       ) t GROUP BY bucket ORDER BY bucket`
    ),
    db.query(
      `SELECT COUNT(*)::int AS total, COALESCE(AVG(match_percent), 0)::float AS avg_score
       FROM semantic_job_matches`
    ),
    db.query(
      `SELECT recommendation, COUNT(*)::int AS count
       FROM interview_session_analyses GROUP BY recommendation`
    ),
    db.query(
      `SELECT analysis_json FROM interview_session_analyses WHERE analysis_json IS NOT NULL`
    ),
    db.query(
      `SELECT
         COUNT(*) FILTER (WHERE score IS NOT NULL)::int AS total,
         COALESCE(AVG(score) FILTER (WHERE score IS NOT NULL), 0)::float AS avg_score,
         COUNT(*) FILTER (WHERE score >= 60)::int AS passed,
         COUNT(*) FILTER (WHERE score IS NOT NULL AND score < 60)::int AS failed
       FROM job_assessments
       WHERE submitted_at IS NOT NULL`
    ),
    db.query(
      `SELECT
         CASE
           WHEN m.match_percent < 40 THEN 'low'
           WHEN m.match_percent < 70 THEN 'mid'
           ELSE 'high' END AS band,
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE a.status = 'selected')::int AS selected,
         COUNT(*) FILTER (WHERE a.status = 'rejected')::int AS rejected
       FROM applications a
       JOIN semantic_job_matches m
         ON m.student_user_id = a.student_user_id AND m.job_id = a.job_id
       GROUP BY band`
    ),
    db.query(`SELECT year, placed, total_students FROM placement_stats ORDER BY year DESC LIMIT 6`),
  ]);

  const dimSums = { technicalDepthScore: 0, communicationScore: 0, problemSolvingScore: 0, roleFitScore: 0 };
  const dimCounts = { technicalDepthScore: 0, communicationScore: 0, problemSolvingScore: 0, roleFitScore: 0 };
  for (const row of analysisRows.rows) {
    const a = row.analysis_json || {};
    for (const key of Object.keys(dimSums)) {
      const v = Number(a[key]);
      if (Number.isFinite(v) && v > 0) {
        dimSums[key] += v;
        dimCounts[key] += 1;
      }
    }
  }
  const avgDims = {};
  for (const key of Object.keys(dimSums)) {
    avgDims[key] = dimCounts[key] ? +(dimSums[key] / dimCounts[key]).toFixed(2) : 0;
  }

  return res.json({
    match: {
      total: matchSummaryRow.rows[0]?.total || 0,
      avgScore: +(matchSummaryRow.rows[0]?.avg_score || 0).toFixed(1),
      buckets: matchDistRows.rows,
    },
    interview: {
      total: analysisRows.rows.length,
      recommendations: recoRows.rows,
      avgDimensions: avgDims,
    },
    assessment: assessmentRow.rows[0] || { total: 0, avg_score: 0, passed: 0, failed: 0 },
    calibration: calibrationRows.rows,
    placementTrends: placementRows.rows,
  });
}));

// GET /placement/assessment-jobs
router.get("/placement/assessment-jobs", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const { rows } = await db.query(
    `SELECT j.id, j.title, j.required_skills, c.company_name,
            t.id AS template_id, t.enabled, t.generated_at, t.enabled_at,
            t.questions_json,
            jsonb_array_length(COALESCE(t.questions_json, '[]'::jsonb)) AS question_count
     FROM jobs j
     JOIN companies c ON c.user_id = j.company_user_id
     LEFT JOIN job_assessment_templates t ON t.job_id = j.id
     ORDER BY j.created_at DESC`
  );
  res.json(rows);
}));

// POST /placement/jobs/:id/assessment/generate
router.post("/placement/jobs/:id/assessment/generate", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const jobId = Number(req.params.id);

  const { rows: jobRows } = await db.query(
    `SELECT j.id, j.title, j.description, j.required_skills, c.company_name
     FROM jobs j JOIN companies c ON c.user_id = j.company_user_id
     WHERE j.id = $1`,
    [jobId]
  );
  const job = jobRows[0];
  if (!job) return res.status(404).json({ message: "Job not found" });

  const result = await runClaudeInterviewer({
    task: "generate_assessment",
    job,
    studentProfile: {},
  });

  const questions = Array.isArray(result.questions) ? result.questions : [];
  if (!questions.length) {
    return res.status(500).json({ message: "Claude could not generate questions. Please try again." });
  }

  const { rows: upserted } = await db.query(
    `INSERT INTO job_assessment_templates (job_id, questions_json, source, generated_at, enabled, enabled_at)
     VALUES ($1, $2::jsonb, $3, NOW(), true, NOW())
     ON CONFLICT (job_id) DO UPDATE
       SET questions_json = EXCLUDED.questions_json,
           source         = EXCLUDED.source,
           generated_at   = NOW(),
           enabled        = true,
           enabled_at     = NOW()
     RETURNING id, enabled, generated_at`,
    [jobId, JSON.stringify(questions), result.source || "claude"]
  );

  return res.json({ templateId: upserted[0].id, questions, enabled: true, questionCount: questions.length });
}));

// PUT /placement/jobs/:id/assessment/toggle
router.put("/placement/jobs/:id/assessment/toggle", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const jobId = Number(req.params.id);
  const { enabled } = req.body;
  if (typeof enabled !== "boolean") return res.status(400).json({ message: "enabled (boolean) is required" });

  const { rows } = await db.query(
    `UPDATE job_assessment_templates
     SET enabled = $1, enabled_at = CASE WHEN $1 THEN NOW() ELSE enabled_at END
     WHERE job_id = $2
     RETURNING id, enabled`,
    [enabled, jobId]
  );
  if (!rows.length) return res.status(404).json({ message: "No assessment template found for this job" });
  res.json(rows[0]);
}));

// POST /placement/jobs — placement dept creates a job (auto-approved)
router.post("/placement/jobs", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const {
    title, description, location, minCgpa, ctcLpa, eligibleBranches, requiredSkills, companyUserId,
    internshipStipend, degreeLevel, eligibleBatches, jdDoc, jdDocName,
  } = req.body;
  if (!title || !description || !companyUserId) {
    return res.status(400).json({ message: "title, description and companyUserId are required" });
  }

  const companyId = Number(companyUserId);
  const { rows: companyRows } = await db.query(`SELECT user_id FROM companies WHERE user_id = $1`, [companyId]);
  if (!companyRows.length) {
    return res.status(400).json({ message: "Invalid company selected" });
  }

  const { rows } = await db.query(
    `INSERT INTO jobs (company_user_id, title, description, location, min_cgpa, ctc_lpa, eligible_branches, required_skills,
                       internship_stipend, degree_level, eligible_batches, jd_doc, jd_doc_name,
                       status, approved_at, approved_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'approved', NOW(), $14)
     RETURNING *`,
    [
      companyId,
      title,
      description,
      location || "",
      minCgpa || 0,
      ctcLpa != null && ctcLpa !== "" ? Number(ctcLpa) : 0,
      eligibleBranches || "",
      requiredSkills || "",
      internshipStipend != null && internshipStipend !== "" ? Number(internshipStipend) : null,
      degreeLevel || "",
      eligibleBatches || "",
      jdDoc || null,
      jdDocName || null,
      req.user.id,
    ]
  );
  res.status(201).json(rows[0]);
}));

// GET /placement/jobs
router.get("/placement/jobs", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const statusFilter = String(req.query.status || "").trim().toLowerCase();
  const allowed = ["pending", "approved", "rejected"];
  const params = [];
  let where = "";
  if (allowed.includes(statusFilter)) {
    params.push(statusFilter);
    where = `WHERE j.status = $1`;
  }
  const { rows } = await db.query(
    `SELECT j.*, c.company_name
     FROM jobs j
     JOIN companies c ON c.user_id = j.company_user_id
     ${where}
     ORDER BY
       CASE j.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'rejected' THEN 2 ELSE 3 END,
       j.created_at DESC`,
    params
  );
  res.json(rows);
}));

// PUT /placement/jobs/:id
router.put("/placement/jobs/:id", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const jobId = Number(req.params.id);
  const {
    companyUserId, title, description, location, minCgpa, ctcLpa,
    eligibleBranches, requiredSkills, internshipStipend, degreeLevel,
    eligibleBatches, jdDoc, jdDocName,
  } = req.body;

  const nextCompanyId = companyUserId != null ? Number(companyUserId) : null;
  if (nextCompanyId != null) {
    const { rows: companyRows } = await db.query(`SELECT user_id FROM companies WHERE user_id = $1`, [nextCompanyId]);
    if (!companyRows.length) {
      return res.status(400).json({ message: "Invalid company selected" });
    }
  }

  const { rows } = await db.query(
    `UPDATE jobs
     SET company_user_id    = COALESCE($1, company_user_id),
         title              = COALESCE($2, title),
         description        = COALESCE($3, description),
         location           = COALESCE($4, location),
         min_cgpa           = COALESCE($5, min_cgpa),
         ctc_lpa            = COALESCE($6, ctc_lpa),
         eligible_branches  = COALESCE($7, eligible_branches),
         required_skills    = COALESCE($8, required_skills),
         internship_stipend = COALESCE($9, internship_stipend),
         degree_level       = COALESCE($10, degree_level),
         eligible_batches   = COALESCE($11, eligible_batches),
         jd_doc             = COALESCE($12, jd_doc),
         jd_doc_name        = COALESCE($13, jd_doc_name)
     WHERE id = $14
     RETURNING *`,
    [
      nextCompanyId,
      title ?? null,
      description ?? null,
      location ?? null,
      minCgpa != null && minCgpa !== "" ? Number(minCgpa) : null,
      ctcLpa != null && ctcLpa !== "" ? Number(ctcLpa) : null,
      eligibleBranches ?? null,
      requiredSkills ?? null,
      internshipStipend != null && internshipStipend !== "" ? Number(internshipStipend) : null,
      degreeLevel ?? null,
      eligibleBatches ?? null,
      jdDoc ?? null,
      jdDocName ?? null,
      jobId,
    ]
  );

  if (!rows.length) {
    return res.status(404).json({ message: "Job not found" });
  }

  const { rows: outRows } = await db.query(
    `SELECT j.*, c.company_name
     FROM jobs j
     JOIN companies c ON c.user_id = j.company_user_id
     WHERE j.id = $1`,
    [jobId]
  );
  res.json(outRows[0]);
}));

// PUT /placement/jobs/:id/approval
router.put("/placement/jobs/:id/approval", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const jobId = Number(req.params.id);
  const { action, notes } = req.body || {};
  if (!["approve", "reject"].includes(action)) {
    return res.status(400).json({ message: "action must be 'approve' or 'reject'" });
  }
  const nextStatus = action === "approve" ? "approved" : "rejected";

  const { rows } = await db.query(
    `UPDATE jobs
     SET status         = $1,
         approval_notes = $2,
         approved_at    = CASE WHEN $1 = 'approved' THEN NOW() ELSE approved_at END,
         approved_by    = CASE WHEN $1 = 'approved' THEN $3::int ELSE approved_by END
     WHERE id = $4
     RETURNING id, title, status, approval_notes, approved_at, approved_by, company_user_id`,
    [nextStatus, String(notes || ""), req.user.id, jobId]
  );
  if (!rows.length) {
    return res.status(404).json({ message: "Job not found" });
  }

  if (nextStatus === "approved") {
    try {
      const { rows: jobFull } = await db.query(`SELECT * FROM jobs WHERE id = $1`, [jobId]);
      const job = jobFull[0];
      if (job) {
        const allowedBranches = (job.eligible_branches || "").split(",").map((b) => b.trim().toLowerCase()).filter(Boolean);
        const allowedBatches = (job.eligible_batches || "").split(",").map((b) => b.trim()).filter(Boolean);
        const degreeFilter = (job.degree_level || "").trim();
        const { rows: students } = await db.query(
          `SELECT u.email, u.name, s.branch, s.cgpa, s.degree_level, s.batch
           FROM users u JOIN students s ON s.user_id = u.id
           WHERE u.role = 'student'`
        );
        const emails = students
          .filter((s) => {
            if (Number(s.cgpa || 0) < Number(job.min_cgpa || 0)) return false;
            if (allowedBranches.length && !allowedBranches.includes(String(s.branch || "").trim().toLowerCase())) return false;
            if (degreeFilter && String(s.degree_level || "").trim() !== degreeFilter) return false;
            if (allowedBatches.length && !allowedBatches.includes(String(s.batch || "").trim())) return false;
            return true;
          })
          .map((s) => s.email)
          .filter(Boolean);

        if (emails.length) {
          const loginUrl = process.env.APP_LOGIN_URL || "http://localhost:5173";
          await sendMail({
            to: emails.join(","),
            subject: `New campus drive: ${job.title}`,
            text:
              `Hello,\n\n` +
              `A new opportunity matching your profile has been posted: ${job.title}.\n\n` +
              `${job.description || ""}\n\n` +
              `Apply on the placement portal: ${loginUrl}\n\n` +
              `Regards,\nPlacement Cell`,
          });
        }
      }
    } catch (err) {
      console.error("job-approval broadcast failed:", err.message);
    }
  }

  res.json({ message: `Job ${nextStatus}.`, job: rows[0] });
}));

// GET /placement/jobs/:id/applications
router.get("/placement/jobs/:id/applications", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const jobId = Number(req.params.id);
  const { rows } = await db.query(
    `SELECT a.id, a.status, a.match_percentage, a.skill_gap, u.name, u.email, s.branch, s.cgpa, s.skills, s.projects,
            ia.recommendation AS interview_recommendation,
            ia.summary AS interview_summary,
            ia.analysis_json AS interview_analysis_json,
            ia.completed_at AS interview_completed_at
     FROM applications a
     JOIN users u ON a.student_user_id = u.id
     JOIN students s ON s.user_id = u.id
     LEFT JOIN LATERAL (
       SELECT recommendation, summary, analysis_json, completed_at
       FROM interview_session_analyses
       WHERE application_id = a.id
       ORDER BY completed_at DESC
       LIMIT 1
     ) ia ON true
     WHERE a.job_id = $1
     ORDER BY a.created_at DESC`,
    [jobId]
  );

  res.json(rows);
}));

// GET /placement/verifications
router.get("/placement/verifications", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, s.branch, s.cgpa, s.verification_status, s.verification_notes
     FROM users u JOIN students s ON u.id = s.user_id
     ORDER BY
       CASE s.verification_status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'rejected' THEN 2 ELSE 3 END,
       u.name ASC`
  );
  res.json(rows);
}));

// PUT /placement/verifications/:studentId
router.put("/placement/verifications/:studentId", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const studentId = Number(req.params.studentId);
  const { action, notes } = req.body;
  if (!["approve", "reject"].includes(action)) {
    return res.status(400).json({ message: "action must be 'approve' or 'reject'" });
  }
  const newStatus = action === "approve" ? "approved" : "rejected";
  const { rowCount } = await db.query(
    `UPDATE students SET verification_status = $1, verification_notes = $2 WHERE user_id = $3`,
    [newStatus, notes || "", studentId]
  );
  if (!rowCount) return res.status(404).json({ message: "Student not found" });

  try {
    const { rows: ur } = await db.query(`SELECT name, email FROM users WHERE id = $1`, [studentId]);
    if (ur.length && ur[0].email) {
      const loginUrl = process.env.APP_LOGIN_URL || "http://localhost:5173";
      const body = newStatus === "approved"
        ? `Hello ${ur[0].name},\n\nYour profile has been verified and approved. You can now apply to campus drives.\n\n${loginUrl}\n\nRegards,\nPlacement Cell`
        : `Hello ${ur[0].name},\n\nYour profile verification was rejected.\nReason: ${notes || "(not provided)"}\n\nPlease review and resubmit: ${loginUrl}\n\nRegards,\nPlacement Cell`;
      await sendMail({
        to: ur[0].email,
        subject: `Profile verification ${newStatus}`,
        text: body,
      });
    }
  } catch (err) {
    console.error("verification mail failed:", err.message);
  }

  res.json({ message: `Student profile ${newStatus}.` });
}));

// GET /placement/jobs/:id/eligible-students
router.get("/placement/jobs/:id/eligible-students", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const jobId = Number(req.params.id);
  if (!Number.isFinite(jobId)) return res.status(400).json({ message: "invalid job id" });
  const { rows: jobRows } = await db.query(`SELECT * FROM jobs WHERE id = $1`, [jobId]);
  if (!jobRows.length) return res.status(404).json({ message: "Job not found" });
  const job = jobRows[0];

  const allowedBranches = (job.eligible_branches || "")
    .split(",").map((b) => b.trim().toLowerCase()).filter(Boolean);
  const allowedBatches = (job.eligible_batches || "")
    .split(",").map((b) => b.trim()).filter(Boolean);
  const degreeFilter = (job.degree_level || "").trim();

  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, s.branch, s.cgpa, s.degree_level, s.batch
     FROM users u JOIN students s ON s.user_id = u.id
     WHERE u.role = 'student'`
  );
  const eligible = rows.filter((s) => {
    if (Number(s.cgpa || 0) < Number(job.min_cgpa || 0)) return false;
    if (allowedBranches.length && !allowedBranches.includes(String(s.branch || "").trim().toLowerCase())) return false;
    if (degreeFilter && String(s.degree_level || "").trim() !== degreeFilter) return false;
    if (allowedBatches.length && !allowedBatches.includes(String(s.batch || "").trim())) return false;
    return true;
  });
  res.json({
    job: { id: job.id, title: job.title },
    students: eligible.map((s) => ({ id: s.id, name: s.name, email: s.email })),
  });
}));

// POST /placement/jobs/:id/mail-eligible
router.post("/placement/jobs/:id/mail-eligible", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const nodemailer = getNodemailer();
  if (!nodemailer) {
    return res.status(500).json({ message: "nodemailer not installed. Run `npm install` in backend/." });
  }
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) {
    return res.status(500).json({ message: "SMTP not configured. Set SMTP_USER and SMTP_PASS (Gmail App Password) in backend/.env." });
  }

  const jobId = Number(req.params.id);
  if (!Number.isFinite(jobId)) return res.status(400).json({ message: "invalid job id" });
  const { rows: jobRows } = await db.query(`SELECT * FROM jobs WHERE id = $1`, [jobId]);
  if (!jobRows.length) return res.status(404).json({ message: "Job not found" });
  const job = jobRows[0];

  const allowedBranches = (job.eligible_branches || "").split(",").map((b) => b.trim().toLowerCase()).filter(Boolean);
  const allowedBatches = (job.eligible_batches || "").split(",").map((b) => b.trim()).filter(Boolean);
  const degreeFilter = (job.degree_level || "").trim();

  const { rows: students } = await db.query(
    `SELECT u.email, s.branch, s.cgpa, s.degree_level, s.batch
     FROM users u JOIN students s ON s.user_id = u.id
     WHERE u.role = 'student'`
  );
  const emails = students
    .filter((s) => {
      if (Number(s.cgpa || 0) < Number(job.min_cgpa || 0)) return false;
      if (allowedBranches.length && !allowedBranches.includes(String(s.branch || "").trim().toLowerCase())) return false;
      if (degreeFilter && String(s.degree_level || "").trim() !== degreeFilter) return false;
      if (allowedBatches.length && !allowedBatches.includes(String(s.batch || "").trim())) return false;
      return true;
    })
    .map((s) => s.email)
    .filter(Boolean);

  if (!emails.length) return res.status(400).json({ message: "No eligible students for this job." });

  const subject = (req.body && req.body.subject) || `Campus Drive: ${job.title}`;
  const text = (req.body && req.body.body) ||
    `Hello,\n\nYou are eligible for the upcoming campus drive: ${job.title}.\n\n` +
    `${job.description || ""}\n\n` +
    `Please log in to the placement portal for further details.\n\n` +
    `Regards,\n${process.env.SMTP_FROM_NAME || "Placement Cell"}`;

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtp.gmail.com",
    port: Number(process.env.SMTP_PORT || 465),
    secure: String(process.env.SMTP_SECURE || "true") === "true",
    auth: { user, pass },
  });
  const fromName = process.env.SMTP_FROM_NAME || "Placement Cell";
  const fromAddr = process.env.MAIL_FROM || user;
  await transporter.sendMail({
    from: `"${fromName}" <${fromAddr}>`,
    to: fromAddr,
    bcc: emails,
    subject,
    text,
  });
  res.json({ message: `Email sent to ${emails.length} eligible student(s).`, count: emails.length });
}));

// GET /placement/resumes/bulk — streams ZIP of all student resumes as PDFs
router.get("/placement/resumes/bulk", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  let archiver, PDFDocument;
  try {
    archiver = require("archiver");
    PDFDocument = require("pdfkit");
  } catch (_) {
    return res.status(500).json({ message: "archiver/pdfkit not installed. Run `npm install` in backend/." });
  }

  const { rows } = await db.query(
    `SELECT u.name, u.email, s.branch, s.cgpa, s.skills, s.projects, s.degree_level, s.batch, s.profile_json
     FROM users u JOIN students s ON u.id = s.user_id
     WHERE u.role = 'student'
     ORDER BY u.name ASC`
  );

  const safe = (s, fallback = "unknown") => {
    const cleaned = String(s || "").trim().replace(/[\\/:*?"<>|\r\n]+/g, "_").replace(/\s+/g, "_");
    return cleaned || fallback;
  };

  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", `attachment; filename="all_resumes_${Date.now()}.zip"`);

  const archive = archiver("zip", { zlib: { level: 9 } });
  archive.on("error", (err) => {
    console.error("[resumes/bulk] archive error:", err);
    try { res.destroy(err); } catch (_) {}
  });
  archive.pipe(res);

  const usedNames = new Set();

  for (const p of rows) {
    const baseName = `${safe(p.email, "no_email").toLowerCase()}_${safe(p.branch, "no_branch")}`;
    let fileName = `${baseName}.pdf`;
    let n = 2;
    while (usedNames.has(fileName)) {
      fileName = `${baseName}_${n}.pdf`;
      n++;
    }
    usedNames.add(fileName);

    const doc = new PDFDocument({ size: "A4", margin: 50 });
    archive.append(doc, { name: fileName });

    doc.fontSize(20).text(p.name || "(Unnamed Student)", { underline: false });
    doc.moveDown(0.2);
    doc.fontSize(10).fillColor("#555").text(p.email || "");
    doc.moveDown(0.6);
    doc.fillColor("#000");

    doc.fontSize(11).font("Helvetica-Bold").text("Academic Details");
    doc.font("Helvetica").fontSize(10);
    doc.text(`Degree Level : ${p.degree_level || "-"}`);
    doc.text(`Batch        : ${p.batch || "-"}`);
    doc.text(`Branch       : ${p.branch || "-"}`);
    doc.text(`CGPA         : ${p.cgpa ?? "-"}`);
    doc.moveDown(0.6);

    doc.fontSize(11).font("Helvetica-Bold").text("Skills");
    doc.font("Helvetica").fontSize(10).text(p.skills || "-");
    doc.moveDown(0.6);

    doc.fontSize(11).font("Helvetica-Bold").text("Projects");
    doc.font("Helvetica").fontSize(10).text(p.projects || "-");
    doc.moveDown(0.6);

    const extras = p.profile_json && typeof p.profile_json === "object" ? p.profile_json : {};
    const skipKeys = new Set(["name", "email", "branch", "cgpa", "skills", "projects",
      "degree_level", "batch", "passport_photo", "verification_status", "verification_notes"]);
    const extraEntries = Object.entries(extras).filter(([k, v]) =>
      !skipKeys.has(k) && v != null && String(v).trim() !== ""
    );
    if (extraEntries.length) {
      doc.fontSize(11).font("Helvetica-Bold").text("Additional Details");
      doc.font("Helvetica").fontSize(10);
      for (const [k, v] of extraEntries) {
        const label = k.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
        doc.text(`${label}: ${String(v)}`);
      }
    }

    doc.end();
  }

  await archive.finalize();
}));

// GET /placement/public-feedback
router.get("/placement/public-feedback", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT id, author_name, email, batch, company, placement_rating, app_rating,
            placement_feedback, app_feedback, created_at
     FROM public_feedback
     ORDER BY created_at DESC`
  );
  res.json(rows);
}));

module.exports = router;
