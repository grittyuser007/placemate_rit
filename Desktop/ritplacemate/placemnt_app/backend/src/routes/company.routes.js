const { Router } = require("express");
const db = require("../db");
const { authRequired, requireRole } = require("../middleware");
const { sendMail } = require("../utils/email");
const { checkBandOfferAvailability } = require("../services/eligibility.service");

const router = Router();

router.get("/company/results", authRequired, requireRole("company"), async (req, res) => {
  const { rows } = await db.query(
    `SELECT * FROM results WHERE published_by = $1 ORDER BY created_at DESC`,
    [req.user.id]
  );
  res.json(rows);
});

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

router.get("/company/jobs", authRequired, requireRole("company"), async (req, res) => {
  const { rows } = await db.query(
    `SELECT id, title, description, location, min_cgpa, ctc_lpa, eligible_branches, required_skills,
            internship_stipend, degree_level, eligible_batches, jd_doc, jd_doc_name,
            status, approval_notes, approved_at, created_at
     FROM jobs WHERE company_user_id = $1 ORDER BY created_at DESC`,
    [req.user.id]
  );
  res.json(rows);
});

router.post("/company/jobs", authRequired, requireRole("company"), async (req, res) => {
  const {
    title, description, location, minCgpa, ctcLpa, eligibleBranches, requiredSkills,
    internshipStipend, degreeLevel, eligibleBatches, jdDoc, jdDocName,
  } = req.body || {};
  if (!title || !description) {
    return res.status(400).json({ message: "title and description are required" });
  }
  const { rows } = await db.query(
    `INSERT INTO jobs (company_user_id, title, description, location, min_cgpa, ctc_lpa, eligible_branches, required_skills,
                       internship_stipend, degree_level, eligible_batches, jd_doc, jd_doc_name, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'pending')
     RETURNING *`,
    [
      req.user.id, title, description, location || "",
      minCgpa != null && minCgpa !== "" ? Number(minCgpa) : 0,
      ctcLpa != null && ctcLpa !== "" ? Number(ctcLpa) : 0,
      eligibleBranches || "", requiredSkills || "",
      internshipStipend != null && internshipStipend !== "" ? Number(internshipStipend) : null,
      degreeLevel || "", eligibleBatches || "", jdDoc || null, jdDocName || null,
    ]
  );
  res.status(201).json({ message: "Recruitment request submitted. Awaiting placement department approval.", job: rows[0] });
});

router.put("/company/jobs/:id/resubmit", authRequired, requireRole("company"), async (req, res) => {
  const jobId = Number(req.params.id);
  if (!Number.isFinite(jobId)) return res.status(400).json({ message: "Invalid job id" });

  const { rows: ownedJob } = await db.query(
    `SELECT id, status FROM jobs WHERE id = $1 AND company_user_id = $2`,
    [jobId, req.user.id]
  );
  if (!ownedJob.length) return res.status(404).json({ message: "Job not found for this company" });
  if (String(ownedJob[0].status || "").toLowerCase() !== "rejected") {
    return res.status(400).json({ message: "Only rejected jobs can be resubmitted" });
  }

  const { rows } = await db.query(
    `UPDATE jobs SET status = 'pending', approval_notes = '', approved_at = NULL, approved_by = NULL
     WHERE id = $1 RETURNING id, title, status, approval_notes, approved_at, created_at`,
    [jobId]
  );
  res.json({ message: "Job request re-submitted for approval.", job: rows[0] });
});

router.get("/company/jobs/:id/applications", authRequired, requireRole("company"), async (req, res) => {
  const jobId = Number(req.params.id);
  const { rows: ownedJob } = await db.query(
    `SELECT id FROM jobs WHERE id = $1 AND company_user_id = $2`,
    [jobId, req.user.id]
  );
  if (!ownedJob.length) return res.status(404).json({ message: "Job not found for this company" });

  const { rows } = await db.query(
    `SELECT a.id, a.status, a.match_percentage, a.skill_gap, a.created_at,
            u.name, u.email, s.branch, s.cgpa, s.skills, s.projects,
            ia.recommendation AS interview_recommendation,
            ia.summary AS interview_summary,
            ia.analysis_json AS interview_analysis_json,
            ia.completed_at AS interview_completed_at
     FROM applications a
     JOIN users u ON u.id = a.student_user_id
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
});

router.put("/company/applications/:id/status", authRequired, requireRole("company"), async (req, res) => {
  const applicationId = Number(req.params.id);
  const { status } = req.body;

  if (!status || !String(status).trim()) {
    return res.status(400).json({ message: "status is required" });
  }

  const normalized = String(status).trim().toLowerCase();
  const allowedStatuses = ["applied", "shortlisted", "interview", "selected", "rejected", "hold"];
  if (!allowedStatuses.includes(normalized)) {
    return res.status(400).json({ message: "Invalid status" });
  }

  const { rows: appRows } = await db.query(
    `SELECT a.id, a.job_id, a.student_user_id, a.status AS prev_status, j.company_user_id
     FROM applications a JOIN jobs j ON j.id = a.job_id
     WHERE a.id = $1 AND j.company_user_id = $2`,
    [applicationId, req.user.id]
  );
  if (!appRows.length) return res.status(404).json({ message: "Application not found for this company" });
  const prev = appRows[0];

  if (normalized === "selected" && prev.prev_status !== "selected") {
    const bandCheck = await checkBandOfferAvailability(prev.student_user_id, prev.job_id, {
      excludeApplicationId: applicationId,
    });
    if (!bandCheck.ok) {
      return res.json({ blocked: true, reason: bandCheck.reason, band: bandCheck.band?.band_name || null });
    }
  }

  const { rows } = await db.query(
    `UPDATE applications SET status = $1 WHERE id = $2
     RETURNING id, job_id, student_user_id, status, match_percentage, skill_gap, created_at`,
    [normalized, applicationId]
  );

  if (prev.prev_status !== normalized) {
    try {
      const { rows: ctx } = await db.query(
        `SELECT u.name AS student_name, u.email AS student_email,
                j.title AS job_title, cu.name AS company_name
         FROM applications a
         JOIN users u ON u.id = a.student_user_id
         JOIN jobs j ON j.id = a.job_id
         JOIN users cu ON cu.id = j.company_user_id
         WHERE a.id = $1`,
        [applicationId]
      );
      if (ctx.length && ctx[0].student_email) {
        const c = ctx[0];
        const loginUrl = process.env.APP_LOGIN_URL || "http://localhost:5173";
        const labels = {
          applied: "received", shortlisted: "shortlisted",
          interview: "moved to the interview round", selected: "selected",
          rejected: "not shortlisted", hold: "placed on hold",
        };
        const verb = labels[normalized] || `updated to ${normalized}`;
        await sendMail({
          to: c.student_email,
          subject: `Application update: ${c.job_title} (${c.company_name})`,
          text:
            `Hello ${c.student_name},\n\n` +
            `Your application for "${c.job_title}" at ${c.company_name} has been ${verb}.\n\n` +
            `Log in to the placement portal for details: ${loginUrl}\n\n` +
            `Regards,\nPlacement Cell`,
        });
      }
    } catch (err) {
      console.error("status-change mail failed:", err.message);
    }
  }

  res.json(rows[0]);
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

router.get("/company/feedback", authRequired, requireRole("company"), async (_req, res) => {
  const { rows } = await db.query(`SELECT * FROM feedback ORDER BY created_at DESC LIMIT 50`);
  res.json(rows);
});

router.post("/company/feedback", authRequired, requireRole("company"), async (req, res) => {
  const applicationId = Number(req.body.applicationId);
  const content = String(req.body.content || "").trim();
  if (!applicationId || !content) {
    return res.status(400).json({ message: "applicationId and content are required" });
  }

  const { rows: appRows } = await db.query(
    `SELECT a.id, u.name AS student_name, j.title AS job_title
     FROM applications a
     JOIN users u ON u.id = a.student_user_id
     JOIN jobs j ON j.id = a.job_id
     WHERE a.id = $1 AND j.company_user_id = $2`,
    [applicationId, req.user.id]
  );

  const appRow = appRows[0];
  if (!appRow) return res.status(404).json({ message: "Application not found for this company" });

  const feedbackContent = `[${appRow.job_title}] ${content}`;
  const { rows } = await db.query(
    `INSERT INTO feedback (student_name, content) VALUES ($1, $2) RETURNING *`,
    [appRow.student_name, feedbackContent]
  );
  res.status(201).json(rows[0]);
});

module.exports = router;
