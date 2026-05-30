const { Router } = require("express");
const crypto = require("crypto");
const db = require("../db");
const { authRequired, requireRole } = require("../middleware");
const { matchResumeToJob, skillGap } = require("../ai");
const { sendMail } = require("../utils/email");
const { runClaudeAI } = require("../utils/python");
const { checkBandOfferAvailability } = require("../services/eligibility.service");

const router = Router();

router.get("/me", authRequired, async (req, res) => {
  const { rows } = await db.query(`SELECT id, email, role, name FROM users WHERE id = $1`, [req.user.id]);
  return res.json(rows[0]);
});

router.get("/student/profile", authRequired, requireRole("student"), async (req, res) => {
  const { rows } = await db.query(
    `SELECT u.name, u.email, s.branch, s.cgpa, s.skills, s.projects, s.profile_json,
            s.degree_level, s.batch, s.passport_photo,
            s.verification_status, s.verification_notes
     FROM users u JOIN students s ON u.id = s.user_id
     WHERE u.id = $1`,
    [req.user.id]
  );
  const r = rows[0] || {};
  const profileJson = r.profile_json || {};
  delete profileJson.verification_status;
  delete profileJson.verification_notes;
  return res.json({
    name: r.name,
    email: r.email,
    branch: r.branch,
    cgpa: r.cgpa,
    skills: r.skills,
    projects: r.projects,
    ...profileJson,
    degree_level: r.degree_level || "",
    batch: r.batch || "",
    passport_photo: r.passport_photo || "",
    verification_status: r.verification_status || "not_submitted",
    verification_notes: r.verification_notes || "",
  });
});

router.put("/student/profile", authRequired, requireRole("student"), async (req, res) => {
  const {
    name, email: _email, verification_status: _vs, verification_notes: _vn,
    degree_level, batch, passport_photo,
    branch: _ignoredBranch, cgpa: _ignoredCgpa,
    ...profileData
  } = req.body;
  const { skills, projects } = profileData;
  await db.query(`UPDATE users SET name = $1 WHERE id = $2`, [name || "", req.user.id]);
  await db.query(
    `UPDATE students SET skills = $1, projects = $2, profile_json = $3,
       degree_level = COALESCE(NULLIF($4, ''), degree_level),
       batch = COALESCE(NULLIF($5, ''), batch),
       passport_photo = COALESCE(NULLIF($6, ''), passport_photo),
       verification_status = 'approved',
       verification_notes = ''
     WHERE user_id = $7`,
    [skills || "", projects || "", JSON.stringify(profileData),
     degree_level || "", batch || "", passport_photo || "",
     req.user.id]
  );
  return res.json({ message: "Profile updated" });
});

router.get("/student/resume", authRequired, requireRole("student"), async (req, res) => {
  const { rows } = await db.query(
    `SELECT u.name, u.email, s.branch, s.cgpa, s.skills, s.projects
     FROM users u JOIN students s ON u.id = s.user_id WHERE u.id = $1`,
    [req.user.id]
  );
  const p = rows[0];
  const resume = `\n${p.name}\nEmail: ${p.email}\n\nCareer Objective:\nMotivated ${p.branch} student looking for opportunities to contribute and learn.\n\nAcademic Details:\n- Branch: ${p.branch}\n- CGPA: ${p.cgpa}\n\nSkills:\n${p.skills}\n\nProjects:\n${p.projects}\n\nDeclaration:\nI hereby declare the above details are true to the best of my knowledge.`;
  return res.json({ resume });
});

router.get("/jobs", authRequired, async (req, res) => {
  if (req.user.role !== "student") {
    const { rows: jobs } = await db.query(
      `SELECT j.*, c.company_name
       FROM jobs j JOIN companies c ON j.company_user_id = c.user_id
       ORDER BY j.created_at DESC`
    );
    return res.json(jobs);
  }

  const { rows: jobs } = await db.query(
    `SELECT
       j.*,
       c.company_name,
       a.id AS application_id,
       a.status AS application_status,
       a.created_at AS application_created_at,
       ia.id AS interview_analysis_id,
       COALESCE(t.enabled, false) AS assessment_enabled,
       ja.id AS assessment_attempt_id,
       ja.score AS assessment_score,
       ja.submitted_at AS assessment_submitted_at
     FROM jobs j
     JOIN companies c ON j.company_user_id = c.user_id
     LEFT JOIN applications a
       ON a.job_id = j.id AND a.student_user_id = $1
     LEFT JOIN interview_session_analyses ia
       ON ia.application_id = a.id
     LEFT JOIN job_assessment_templates t
       ON t.job_id = j.id
     LEFT JOIN job_assessments ja
       ON ja.job_id = j.id AND ja.student_user_id = $1
     WHERE j.status = 'approved'
     ORDER BY j.created_at DESC`,
    [req.user.id]
  );

  const { rows: studentRows } = await db.query(`SELECT branch, cgpa, skills FROM students WHERE user_id = $1`, [req.user.id]);
  const student = studentRows[0];
  if (!student) return res.json([]);

  const studentBranch = (student.branch || "").trim().toLowerCase();
  const studentCgpa = Number(student.cgpa || 0);
  const studentSkills = student.skills || "";

  const enhanced = jobs.map((job) => {
    const reasons = [];
    if (studentCgpa < Number(job.min_cgpa || 0)) {
      reasons.push(`CGPA ${studentCgpa.toFixed(2)} is below minimum ${Number(job.min_cgpa || 0).toFixed(2)}`);
    }

    const allowedBranches = (job.eligible_branches || "")
      .split(",")
      .map((b) => b.trim().toLowerCase())
      .filter(Boolean);

    if (allowedBranches.length && !allowedBranches.includes(studentBranch)) {
      reasons.push(`Branch '${student.branch || "N/A"}' is not in eligible branches: ${job.eligible_branches}`);
    }

    const isEligible = reasons.length === 0;
    const match = matchResumeToJob(studentSkills, `${job.description} ${job.required_skills || ""}`);
    const gaps = skillGap(studentSkills, job.required_skills || "");
    return {
      ...job,
      matchPercentage: match.percent,
      skillGap: gaps,
      isEligible,
      ineligibilityReasons: reasons,
      hasApplied: Boolean(job.application_id),
      interviewCompleted: Boolean(job.interview_analysis_id),
      assessmentEnabled: Boolean(job.assessment_enabled),
      assessmentSubmitted: Boolean(job.assessment_submitted_at),
      assessmentScore: job.assessment_score == null ? null : Number(job.assessment_score),
    };
  });

  return res.json(enhanced);
});

router.post("/student/jobs/:id/semantic-match", authRequired, requireRole("student"), async (req, res) => {
  const jobId = Number(req.params.id);
  if (!Number.isFinite(jobId)) return res.status(400).json({ message: "invalid job id" });

  try {
    const [{ rows: studentRows }, { rows: jobRows }] = await Promise.all([
      db.query(
        `SELECT u.name, s.branch, s.skills
         FROM students s JOIN users u ON u.id = s.user_id
         WHERE s.user_id = $1`,
        [req.user.id],
      ),
      db.query(
        `SELECT id, title, description, required_skills FROM jobs WHERE id = $1`,
        [jobId],
      ),
    ]);
    const student = studentRows[0];
    const job = jobRows[0];
    if (!student) return res.status(404).json({ message: "Student profile missing" });
    if (!job) return res.status(404).json({ message: "Job not found" });

    const studentSkills = String(student.skills || "");
    const requiredSkills = String(job.required_skills || "");
    const description = String(job.description || "");
    const title = String(job.title || "");

    const hash = crypto
      .createHash("md5")
      .update(`v2||${studentSkills}||${requiredSkills}||${title}||${description.slice(0, 2000)}`)
      .digest("hex");

    const cached = await db.query(
      `SELECT match_percent, matched_skills, missing_skills, summary, recommendation
       FROM semantic_job_matches
       WHERE student_user_id = $1 AND job_id = $2 AND content_hash = $3`,
      [req.user.id, jobId, hash],
    );
    if (cached.rows.length) {
      const row = cached.rows[0];
      return res.json({
        source: "cache",
        matchPercent: Number(row.match_percent || 0),
        matchedSkills: Array.isArray(row.matched_skills) ? row.matched_skills : [],
        missingSkills: Array.isArray(row.missing_skills) ? row.missing_skills : [],
        summary: row.summary || "",
        recommendation: row.recommendation || "",
      });
    }

    let result;
    try {
      const llm = await runClaudeAI({
        task: "semantic_match",
        studentSkills,
        jobDescription: description,
        requiredSkills,
        jobTitle: title,
      });
      result = {
        matchPercent: Math.max(0, Math.min(100, Number(llm.percent) || 0)),
        matchedSkills: Array.isArray(llm.matchedKeywords) ? llm.matchedKeywords : [],
        missingSkills: Array.isArray(llm.missingSkills) ? llm.missingSkills : [],
        summary: typeof llm.summary === "string" ? llm.summary : "",
        recommendation: typeof llm.recommendation === "string" ? llm.recommendation : "",
      };
    } catch (llmErr) {
      console.warn("[semantic-match] LLM failed, falling back to keyword match:", llmErr.message);
      const { percent, matchedKeywords } = matchResumeToJob(
        studentSkills,
        `${description} ${requiredSkills}`,
      );
      result = {
        matchPercent: percent,
        matchedSkills: matchedKeywords,
        missingSkills: skillGap(studentSkills, requiredSkills),
        summary: "",
        recommendation: "",
      };
    }

    await db.query(
      `INSERT INTO semantic_job_matches
         (student_user_id, job_id, content_hash, match_percent, matched_skills,
          missing_skills, summary, recommendation, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, NOW())
       ON CONFLICT (student_user_id, job_id) DO UPDATE
         SET content_hash   = EXCLUDED.content_hash,
             match_percent  = EXCLUDED.match_percent,
             matched_skills = EXCLUDED.matched_skills,
             missing_skills = EXCLUDED.missing_skills,
             summary        = EXCLUDED.summary,
             recommendation = EXCLUDED.recommendation,
             updated_at     = NOW()`,
      [
        req.user.id,
        jobId,
        hash,
        result.matchPercent,
        JSON.stringify(result.matchedSkills),
        JSON.stringify(result.missingSkills),
        result.summary,
        result.recommendation,
      ],
    );

    return res.json({ source: "llm", ...result });
  } catch (err) {
    console.error("[semantic-match] Error:", err.message);
    return res.status(500).json({ message: `Semantic match failed: ${err.message}` });
  }
});

router.post("/student/jobs/:id/apply", authRequired, requireRole("student"), async (req, res) => {
  const jobId = Number(req.params.id);
  const { rows: studentRows } = await db.query(`SELECT * FROM students WHERE user_id = $1`, [req.user.id]);
  const student = studentRows[0];
  if (!student) return res.status(404).json({ message: "Student profile missing" });

  const { rows: jobRows } = await db.query(`SELECT * FROM jobs WHERE id = $1`, [jobId]);
  const job = jobRows[0];
  if (!job) return res.status(404).json({ message: "Job not found" });

  const allowedBranches = (job.eligible_branches || "")
    .split(",")
    .map((b) => b.trim().toLowerCase())
    .filter(Boolean);

  if (student.verification_status !== "approved") {
    return res.status(403).json({ message: "Your CGPA and branch must be verified by the placement department before you can apply." });
  }

  if (String(job.status || "approved") !== "approved") {
    return res.status(404).json({ message: "Job not found" });
  }

  if (student.cgpa < Number(job.min_cgpa || 0)) {
    return res.status(400).json({ message: "Not eligible due to CGPA criteria" });
  }

  if (allowedBranches.length && !allowedBranches.includes((student.branch || "").toLowerCase())) {
    return res.status(400).json({ message: "Not eligible due to branch criteria" });
  }

  const bandCheck = await checkBandOfferAvailability(req.user.id, jobId);
  if (!bandCheck.ok) {
    return res.json({
      blocked: true,
      reason: bandCheck.reason,
      band: bandCheck.band?.band_name || null,
    });
  }

  const match = matchResumeToJob(student.skills, `${job.description} ${job.required_skills || ""}`);
  const gaps = skillGap(student.skills, job.required_skills || "");

  await db.query(
    `INSERT INTO applications (job_id, student_user_id, status, match_percentage, skill_gap)
     VALUES ($1, $2, 'applied', $3, $4)
     ON CONFLICT (job_id, student_user_id)
     DO UPDATE SET match_percentage = EXCLUDED.match_percentage, skill_gap = EXCLUDED.skill_gap`,
    [jobId, req.user.id, match.percent, gaps.join(", ")]
  );

  try {
    const { rows: ur } = await db.query(`SELECT name, email FROM users WHERE id = $1`, [req.user.id]);
    if (ur.length && ur[0].email) {
      const loginUrl = process.env.APP_LOGIN_URL || "http://localhost:5173";
      await sendMail({
        to: ur[0].email,
        subject: `Application received: ${job.title}`,
        text:
          `Hello ${ur[0].name},\n\n` +
          `We've received your application for "${job.title}".\n` +
          `Skill match: ${match.percent}%${gaps.length ? `\nSkill gaps to work on: ${gaps.join(", ")}` : ""}\n\n` +
          `Track your application at: ${loginUrl}\n\n` +
          `Regards,\nPlacement Cell`,
      });
    }
  } catch (err) {
    console.error("apply confirmation mail failed:", err.message);
  }

  return res.json({ message: "Applied successfully", matchPercentage: match.percent, skillGap: gaps });
});

router.get("/student/results", authRequired, requireRole("student"), async (_req, res) => {
  const { rows } = await db.query(`SELECT * FROM results ORDER BY created_at DESC`);
  return res.json(rows);
});

router.get("/student/transparency", authRequired, requireRole("student"), async (_req, res) => {
  const [results, stats, feedback] = await Promise.all([
    db.query(`SELECT * FROM results ORDER BY created_at DESC`),
    db.query(`SELECT * FROM placement_stats ORDER BY year DESC`),
    db.query(`SELECT * FROM feedback ORDER BY created_at DESC`),
  ]);

  return res.json({
    results: results.rows,
    stats: stats.rows,
    feedback: feedback.rows,
  });
});

module.exports = router;
