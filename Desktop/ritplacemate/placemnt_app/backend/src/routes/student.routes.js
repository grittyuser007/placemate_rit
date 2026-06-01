const { Router } = require("express");
const db = require("../db");
const { authRequired, requireRole } = require("../middleware");

const router = Router();

router.get("/me", authRequired, async (req, res) => {
  const { rows } = await db.query(`SELECT id, email, role, name FROM users WHERE id = $1`, [req.user.id]);
  return res.json(rows[0]);
});

router.get("/student/profile", authRequired, requireRole("student"), async (req, res) => {
  const { rows } = await db.query(
    `SELECT u.name, u.email, s.usn, s.branch, s.cgpa, s.tenth_percent, s.twelfth_percent,
            s.skills, s.projects, s.profile_json, s.certifications, s.resume_link,
            s.degree_level, s.batch, s.passport_photo, s.placement_status, s.placed_band,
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
    usn: r.usn || "",
    branch: r.branch,
    cgpa: r.cgpa,
    tenth_percent: r.tenth_percent,
    twelfth_percent: r.twelfth_percent,
    skills: r.skills,
    projects: r.projects,
    certifications: r.certifications || "",
    resume_link: r.resume_link || "",
    ...profileJson,
    degree_level: r.degree_level || "",
    batch: r.batch || "",
    passport_photo: r.passport_photo || "",
    placement_status: r.placement_status || "unplaced",
    placed_band: r.placed_band || "",
    verification_status: r.verification_status || "approved",
    verification_notes: r.verification_notes || "",
  });
});

router.put("/student/profile", authRequired, requireRole("student"), async (req, res) => {
  const {
    name, email: _email,
    usn: _usn, branch: _branch, cgpa: _cgpa,
    tenth_percent: _tenth, twelfth_percent: _twelfth,
    certifications, resume_link,
    degree_level, batch, passport_photo,
    skills, projects,
    ...profileData
  } = req.body || {};
  // USN / branch / CGPA / 10th % / 12th % are placement-dept-only fields.

  await db.query(`UPDATE users SET name = $1 WHERE id = $2`, [name || "", req.user.id]);
  await db.query(
    `UPDATE students SET
       skills = $1,
       projects = $2,
       certifications = $3,
       resume_link = $4,
       profile_json = $5::jsonb,
       degree_level = COALESCE(NULLIF($6, ''), degree_level),
       batch = COALESCE(NULLIF($7, ''), batch),
       passport_photo = COALESCE(NULLIF($8, ''), passport_photo)
     WHERE user_id = $9`,
    [
      skills || "",
      projects || "",
      certifications || "",
      resume_link || "",
      JSON.stringify(profileData || {}),
      degree_level || "",
      batch || "",
      passport_photo || "",
      req.user.id,
    ]
  );
  return res.json({ message: "Profile updated" });
});

router.get("/student/resume", authRequired, requireRole("student"), async (req, res) => {
  const { rows } = await db.query(
    `SELECT u.name, u.email, s.branch, s.cgpa, s.skills, s.projects, s.certifications
     FROM users u JOIN students s ON u.id = s.user_id WHERE u.id = $1`,
    [req.user.id]
  );
  const p = rows[0] || {};
  const resume =
    `\n${p.name || ""}\nEmail: ${p.email || ""}\n\n` +
    `Career Objective:\nMotivated ${p.branch || ""} student looking for opportunities to contribute and learn.\n\n` +
    `Academic Details:\n- Branch: ${p.branch || ""}\n- CGPA: ${p.cgpa || ""}\n\n` +
    `Skills:\n${p.skills || ""}\n\n` +
    `Projects:\n${p.projects || ""}\n\n` +
    `Certifications:\n${p.certifications || ""}\n\n` +
    `Declaration:\nI hereby declare the above details are true to the best of my knowledge.`;
  return res.json({ resume });
});

router.get("/student/results", authRequired, requireRole("student"), async (_req, res) => {
  const { rows } = await db.query(`SELECT * FROM results ORDER BY created_at DESC`);
  return res.json(rows);
});

module.exports = router;
