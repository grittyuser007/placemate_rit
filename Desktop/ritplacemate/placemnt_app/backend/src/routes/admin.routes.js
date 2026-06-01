const { Router } = require("express");
const bcrypt = require("bcryptjs");
const db = require("../db");
const { authRequired, requireRole, asyncHandler } = require("../middleware");
const { PLACEMENT_ROLES, VALID_ROLES } = require("../config/constants");
const { sendMail } = require("../utils/email");
const { ensureRoleProfile } = require("../services/eligibility.service");

const router = Router();

// GET /admin/students
router.get("/admin/students", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email,
            s.usn, s.branch, s.cgpa, s.tenth_percent, s.twelfth_percent,
            s.batch, s.degree_level, s.skills, s.projects, s.certifications, s.resume_link,
            s.placement_status, s.placed_band, s.verification_status, s.verification_notes
     FROM users u JOIN students s ON u.id = s.user_id
     ORDER BY u.id ASC`
  );
  res.json(rows);
}));

// POST /admin/students
router.post("/admin/students", authRequired, requireRole("admin"), asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ message: "name, email and password are required" });
  }

  const hash = await bcrypt.hash(password, 10);
  const { rows: userRows } = await db.query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, 'student')
     RETURNING id, name, email, role`,
    [name, email, hash]
  );

  const user = userRows[0];
  await db.query(
    `INSERT INTO students (user_id, branch, cgpa, skills, projects)
     VALUES ($1, '', 0, '', '')
     ON CONFLICT (user_id) DO NOTHING`,
    [user.id]
  );

  res.status(201).json(user);
}));

// POST /admin/students/bulk
router.post("/admin/students/bulk", authRequired, requireRole("admin"), asyncHandler(async (req, res) => {
  const rows = Array.isArray(req.body && req.body.rows) ? req.body.rows : null;
  if (!rows || !rows.length) {
    return res.status(400).json({ message: "rows array is required" });
  }
  if (rows.length > 1000) {
    return res.status(400).json({ message: "max 1000 rows per upload" });
  }

  const errors = [];
  let created = 0;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] || {};
    const name = String(r.name || "").trim();
    const email = String(r.email || "").trim().toLowerCase();
    const password = String(r.password || "").trim();
    if (!name || !email || !password) {
      errors.push({ row: i + 2, email, message: "name, email and password are required" });
      continue;
    }
    try {
      const hash = await bcrypt.hash(password, 10);
      const { rows: userRows } = await db.query(
        `INSERT INTO users (name, email, password_hash, role, must_change_password)
         VALUES ($1, $2, $3, 'student', true)
         RETURNING id`,
        [name, email, hash]
      );
      const userId = userRows[0].id;
      const loginUrl = process.env.APP_LOGIN_URL || "http://localhost:5173";
      const mail = await sendMail({
        to: email,
        subject: "Your Placement Portal account",
        text:
          `Hello ${name},\n\n` +
          `An account has been created for you on the Placement Portal.\n\n` +
          `Login URL: ${loginUrl}\n` +
          `Email: ${email}\n` +
          `Temporary password: ${password}\n\n` +
          `For your security, you will be asked to set a new password the first time you log in.\n\n` +
          `Regards,\n${process.env.SMTP_FROM_NAME || "Placement Cell"}`,
      });
      if (!mail.ok) {
        errors.push({ row: i + 2, email, message: `created, but email failed: ${mail.message}` });
      }
      const cgpaNum = r.cgpa === "" || r.cgpa == null ? 0 : Number(r.cgpa);
      await db.query(
        `INSERT INTO students (user_id, branch, cgpa, skills, projects, degree_level, batch)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (user_id) DO UPDATE SET
           branch = EXCLUDED.branch, cgpa = EXCLUDED.cgpa, skills = EXCLUDED.skills,
           projects = EXCLUDED.projects, degree_level = EXCLUDED.degree_level, batch = EXCLUDED.batch`,
        [
          userId,
          String(r.branch || "").trim(),
          Number.isFinite(cgpaNum) ? cgpaNum : 0,
          String(r.skills || "").trim(),
          String(r.projects || "").trim(),
          String(r.degree_level || "").trim(),
          String(r.batch || "").trim(),
        ]
      );
      created++;
    } catch (err) {
      const msg = String(err.message || "insert failed");
      errors.push({
        row: i + 2,
        email,
        message: /duplicate key/i.test(msg) ? "email already exists" : msg,
      });
    }
  }

  res.json({ created, failed: errors.length, total: rows.length, errors });
}));

// DELETE /admin/students/:id
router.delete("/admin/students/:id", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const { rowCount } = await db.query(`DELETE FROM users WHERE id = $1 AND role = 'student'`, [id]);
  if (!rowCount) return res.status(404).json({ message: "Student not found" });
  res.json({ message: "Student removed" });
}));

// PUT /admin/students/:id/academics — placement-only edit of USN/branch/CGPA/10th %/12th %
router.put("/admin/students/:id/academics", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const { usn, branch, cgpa, tenth_percent, twelfth_percent } = req.body || {};
  const numOrNull = (v) => (v === "" || v == null ? null : Number(v));
  const { rowCount } = await db.query(
    `UPDATE students SET
       usn             = COALESCE(NULLIF($1, ''), usn),
       branch          = COALESCE(NULLIF($2, ''), branch),
       cgpa            = COALESCE($3, cgpa),
       tenth_percent   = COALESCE($4, tenth_percent),
       twelfth_percent = COALESCE($5, twelfth_percent)
     WHERE user_id = $6`,
    [
      usn == null ? "" : String(usn).trim(),
      branch == null ? "" : String(branch).trim(),
      numOrNull(cgpa),
      numOrNull(tenth_percent),
      numOrNull(twelfth_percent),
      id,
    ]
  );
  if (!rowCount) return res.status(404).json({ message: "Student not found" });
  res.json({ message: "Academics updated" });
}));

// PUT /admin/students/:id — full profile edit by placement+admin
router.put("/admin/students/:id", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const {
    name, email, password,
    usn, branch, cgpa, tenth_percent, twelfth_percent,
    batch, degree_level, skills, projects, certifications, resume_link,
    placement_status, placed_band,
  } = req.body || {};
  const numOrNull = (v) => (v === "" || v == null ? null : Number(v));

  const { rows: existingRows } = await db.query(`SELECT id, role FROM users WHERE id = $1`, [id]);
  if (!existingRows.length || existingRows[0].role !== "student") {
    return res.status(404).json({ message: "Student not found" });
  }

  const hash = password ? await bcrypt.hash(password, 10) : null;
  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE users SET
         name = COALESCE($1, name),
         email = COALESCE($2, email),
         password_hash = COALESCE($3, password_hash)
       WHERE id = $4`,
      [name ?? null, email ?? null, hash, id]
    );
    await client.query(
      `UPDATE students SET
         usn             = COALESCE(NULLIF($1, ''), usn),
         branch          = COALESCE(NULLIF($2, ''), branch),
         cgpa            = COALESCE($3, cgpa),
         tenth_percent   = COALESCE($4, tenth_percent),
         twelfth_percent = COALESCE($5, twelfth_percent),
         batch           = COALESCE(NULLIF($6, ''), batch),
         degree_level    = COALESCE(NULLIF($7, ''), degree_level),
         skills          = COALESCE($8, skills),
         projects        = COALESCE($9, projects),
         certifications  = COALESCE($10, certifications),
         resume_link     = COALESCE($11, resume_link),
         placement_status= COALESCE(NULLIF($12, ''), placement_status),
         placed_band     = COALESCE($13, placed_band)
       WHERE user_id = $14`,
      [
        usn == null ? "" : String(usn).trim(),
        branch == null ? "" : String(branch).trim(),
        numOrNull(cgpa),
        numOrNull(tenth_percent),
        numOrNull(twelfth_percent),
        batch == null ? "" : String(batch).trim(),
        degree_level == null ? "" : String(degree_level).trim(),
        skills ?? null,
        projects ?? null,
        certifications ?? null,
        resume_link ?? null,
        placement_status == null ? "" : String(placement_status).trim(),
        placed_band ?? null,
        id,
      ]
    );
    await client.query("COMMIT");
    res.json({ message: "Student updated" });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}));

// GET /admin/companies
router.get("/admin/companies", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, c.company_name, c.description
     FROM users u JOIN companies c ON u.id = c.user_id
     ORDER BY u.id ASC`
  );
  res.json(rows);
}));

// POST /admin/companies
router.post("/admin/companies", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const { name, email, password, companyName, description } = req.body;
  if (!name || !email || !password || !companyName) {
    return res.status(400).json({ message: "name, email, password and companyName are required" });
  }
  const hash = await bcrypt.hash(password, 10);
  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'company') RETURNING id, name, email, role`,
      [name, email, hash]
    );
    const user = rows[0];
    await client.query(
      `INSERT INTO companies (user_id, company_name, description) VALUES ($1, $2, $3)`,
      [user.id, companyName, description || ""]
    );
    await client.query("COMMIT");
    res.status(201).json(user);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}));

// PUT /admin/companies/:id — full profile edit by placement+admin
router.put("/admin/companies/:id", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const { name, email, password, companyName, description } = req.body || {};

  const { rows: existingRows } = await db.query(`SELECT id, role FROM users WHERE id = $1`, [id]);
  if (!existingRows.length || existingRows[0].role !== "company") {
    return res.status(404).json({ message: "Company not found" });
  }
  const hash = password ? await bcrypt.hash(password, 10) : null;
  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE users SET
         name = COALESCE($1, name),
         email = COALESCE($2, email),
         password_hash = COALESCE($3, password_hash)
       WHERE id = $4`,
      [name ?? null, email ?? null, hash, id]
    );
    await client.query(
      `UPDATE companies SET
         company_name = COALESCE(NULLIF($1, ''), company_name),
         description  = COALESCE($2, description)
       WHERE user_id = $3`,
      [companyName == null ? "" : String(companyName).trim(), description ?? null, id]
    );
    await client.query("COMMIT");
    res.json({ message: "Company updated" });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}));

// DELETE /admin/companies/:id
router.delete("/admin/companies/:id", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const { rowCount } = await db.query(`DELETE FROM users WHERE id = $1 AND role = 'company'`, [id]);
  if (!rowCount) return res.status(404).json({ message: "Company not found" });
  res.json({ message: "Company removed" });
}));

// GET /admin/dashboard
router.get("/admin/dashboard", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  const [totalsQ, jobsTrendQ, applicationsTrendQ] = await Promise.all([
    db.query(
      `SELECT
        (SELECT COUNT(*)::int FROM users WHERE role = 'student') AS students,
        (SELECT COUNT(*)::int FROM users WHERE role = 'company') AS companies,
        (SELECT COUNT(*)::int FROM jobs) AS jobs,
        (SELECT COUNT(*)::int FROM applications) AS applications,
        (SELECT COUNT(DISTINCT student_user_id)::int FROM applications) AS unique_applicants`
    ),
    db.query(
      `WITH months AS (
         SELECT generate_series(
           date_trunc('month', NOW()) - INTERVAL '5 months',
           date_trunc('month', NOW()),
           INTERVAL '1 month'
         ) AS month_start
       )
       SELECT
         TO_CHAR(m.month_start, 'Mon') AS label,
         COALESCE(COUNT(j.id), 0)::int AS count
       FROM months m
       LEFT JOIN jobs j
         ON date_trunc('month', j.created_at) = m.month_start
       GROUP BY m.month_start
       ORDER BY m.month_start`
    ),
    db.query(
      `WITH months AS (
         SELECT generate_series(
           date_trunc('month', NOW()) - INTERVAL '5 months',
           date_trunc('month', NOW()),
           INTERVAL '1 month'
         ) AS month_start
       )
       SELECT
         TO_CHAR(m.month_start, 'Mon') AS label,
         COALESCE(COUNT(a.id), 0)::int AS count
       FROM months m
       LEFT JOIN applications a
         ON date_trunc('month', a.created_at) = m.month_start
       GROUP BY m.month_start
       ORDER BY m.month_start`
    ),
  ]);

  const totals = totalsQ.rows[0] || {
    students: 0,
    companies: 0,
    jobs: 0,
    applications: 0,
    unique_applicants: 0,
  };

  res.json({
    totals,
    jobsTrend: jobsTrendQ.rows,
    applicationsTrend: applicationsTrendQ.rows,
  });
}));

// GET /admin/placement-dept
router.get("/admin/placement-dept", authRequired, requireRole("admin"), asyncHandler(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT id, name, email, role
     FROM users
     WHERE role = 'placement_dept'
     ORDER BY id ASC`
  );
  res.json(rows);
}));

// POST /admin/placement-dept
router.post("/admin/placement-dept", authRequired, requireRole("admin"), asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ message: "name, email and password are required" });
  }

  const hash = await bcrypt.hash(password, 10);
  const { rows } = await db.query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, 'placement_dept')
     RETURNING id, name, email, role`,
    [name, email, hash]
  );
  res.status(201).json(rows[0]);
}));

// PUT /admin/placement-dept/:id — admin-only edit of placement-dept user
router.put("/admin/placement-dept/:id", authRequired, requireRole("admin"), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const { name, email, password } = req.body || {};
  const { rows: existingRows } = await db.query(`SELECT id, role FROM users WHERE id = $1`, [id]);
  if (!existingRows.length || existingRows[0].role !== "placement_dept") {
    return res.status(404).json({ message: "Placement department user not found" });
  }
  const hash = password ? await bcrypt.hash(password, 10) : null;
  const { rows } = await db.query(
    `UPDATE users SET
       name = COALESCE($1, name),
       email = COALESCE($2, email),
       password_hash = COALESCE($3, password_hash)
     WHERE id = $4
     RETURNING id, name, email, role`,
    [name ?? null, email ?? null, hash, id]
  );
  res.json(rows[0]);
}));

// DELETE /admin/placement-dept/:id
router.delete("/admin/placement-dept/:id", authRequired, requireRole("admin"), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const { rowCount } = await db.query(
    `DELETE FROM users WHERE id = $1 AND role = 'placement_dept'`,
    [id]
  );
  if (!rowCount) return res.status(404).json({ message: "Placement department user not found" });
  res.json({ message: "Placement department user removed" });
}));

// GET /admin/users
router.get("/admin/users", authRequired, requireRole("admin"), asyncHandler(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, u.role, c.company_name
     FROM users u
     LEFT JOIN companies c ON c.user_id = u.id
     ORDER BY u.id ASC`
  );
  res.json(rows);
}));

// POST /admin/users
router.post("/admin/users", authRequired, requireRole("admin"), asyncHandler(async (req, res) => {
  const { name, email, password, role, companyName, companyDescription } = req.body;

  if (!name || !email || !password || !role) {
    return res.status(400).json({ message: "name, email, password and role are required" });
  }
  if (!VALID_ROLES.includes(role)) {
    return res.status(400).json({ message: "Invalid role" });
  }
  if (role === "company" && !companyName) {
    return res.status(400).json({ message: "companyName is required for company role" });
  }

  const hash = await bcrypt.hash(password, 10);
  const client = await db.pool.connect();

  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, email, role`,
      [name, email, hash, role]
    );
    const user = rows[0];

    await ensureRoleProfile(client, user, { companyName, companyDescription });

    await client.query("COMMIT");
    const { rows: outRows } = await db.query(
      `SELECT u.id, u.name, u.email, u.role, c.company_name
       FROM users u
       LEFT JOIN companies c ON c.user_id = u.id
       WHERE u.id = $1`,
      [user.id]
    );
    return res.status(201).json(outRows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}));

// PUT /admin/users/:id
router.put("/admin/users/:id", authRequired, requireRole("admin"), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const { name, email, password, companyName, companyDescription } = req.body;

  const { rows: existingRows } = await db.query(`SELECT id, role FROM users WHERE id = $1`, [id]);
  const existing = existingRows[0];
  if (!existing) return res.status(404).json({ message: "User not found" });

  const hash = password ? await bcrypt.hash(password, 10) : null;
  const client = await db.pool.connect();

  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `UPDATE users
       SET name = COALESCE($1, name),
           email = COALESCE($2, email),
           password_hash = COALESCE($3, password_hash)
       WHERE id = $4
       RETURNING id, name, email, role`,
      [name ?? null, email ?? null, hash, id]
    );

    if (rows[0].role === "company") {
      await ensureRoleProfile(client, rows[0], { companyName, companyDescription });
    }

    await client.query("COMMIT");

    const { rows: outRows } = await db.query(
      `SELECT u.id, u.name, u.email, u.role, c.company_name
       FROM users u
       LEFT JOIN companies c ON c.user_id = u.id
       WHERE u.id = $1`,
      [id]
    );
    return res.json(outRows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}));

// DELETE /admin/users/:id
router.delete("/admin/users/:id", authRequired, requireRole("admin"), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) {
    return res.status(400).json({ message: "You cannot delete your own account" });
  }

  const { rowCount } = await db.query(`DELETE FROM users WHERE id = $1`, [id]);
  if (!rowCount) return res.status(404).json({ message: "User not found" });
  res.json({ message: "User removed" });
}));

// GET /admin/bands
router.get("/admin/bands", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT id, band_name, min_ctc, max_ctc, offers_allowed
     FROM placement_bands
     ORDER BY min_ctc ASC`
  );
  res.json(rows);
}));

// POST /admin/bands
router.post("/admin/bands", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const { bandName, minCtc, maxCtc, offersAllowed } = req.body || {};
  if (!bandName || !String(bandName).trim()) {
    return res.status(400).json({ message: "bandName is required" });
  }
  const minVal = Number(minCtc);
  if (!Number.isFinite(minVal) || minVal < 0) {
    return res.status(400).json({ message: "minCtc must be a non-negative number" });
  }
  const maxVal = maxCtc === "" || maxCtc == null ? null : Number(maxCtc);
  if (maxVal != null && (!Number.isFinite(maxVal) || maxVal <= minVal)) {
    return res.status(400).json({ message: "maxCtc must be greater than minCtc (or empty for no upper bound)" });
  }
  const cap = offersAllowed == null || offersAllowed === "" ? 1 : Math.max(0, Number(offersAllowed) || 0);

  const { rows } = await db.query(
    `INSERT INTO placement_bands (band_name, min_ctc, max_ctc, offers_allowed)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (band_name)
     DO UPDATE SET min_ctc = EXCLUDED.min_ctc,
                   max_ctc = EXCLUDED.max_ctc,
                   offers_allowed = EXCLUDED.offers_allowed
     RETURNING id, band_name, min_ctc, max_ctc, offers_allowed`,
    [String(bandName).trim(), minVal, maxVal, cap]
  );
  res.json(rows[0]);
}));

// DELETE /admin/bands/:id
router.delete("/admin/bands/:id", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const { rowCount } = await db.query(`DELETE FROM placement_bands WHERE id = $1`, [id]);
  if (!rowCount) return res.status(404).json({ message: "Band not found" });
  res.json({ message: "Band removed" });
}));

// assessments removed — superseded by job-level extra_fields

// drives + stats removed — superseded by published jobs + stats.service

// GET /admin/resume-template
router.get("/admin/resume-template", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  const { rows } = await db.query(`SELECT * FROM resume_template_fields ORDER BY field_order ASC`);
  res.json(rows);
}));

// POST /admin/resume-template
router.post("/admin/resume-template", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const { fieldLabel, fieldType = "text", section = "General", required = false } = req.body;
  if (!fieldLabel) return res.status(400).json({ message: "fieldLabel is required" });
  const fieldKey = fieldLabel.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  const { rows: maxRows } = await db.query(`SELECT MAX(field_order) AS m FROM resume_template_fields`);
  const order = (maxRows[0].m || 0) + 1;
  const { rows } = await db.query(
    `INSERT INTO resume_template_fields (field_key, field_label, field_type, section, field_order, required) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [fieldKey, fieldLabel, fieldType, section, order, required]
  );
  res.status(201).json(rows[0]);
}));

// PUT /admin/resume-template/:id
router.put("/admin/resume-template/:id", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const { fieldLabel, fieldType, section, required, active, fieldOrder } = req.body;
  const { rows } = await db.query(
    `UPDATE resume_template_fields
     SET field_label = COALESCE($1, field_label),
         field_type  = COALESCE($2, field_type),
         section     = COALESCE($3, section),
         required    = COALESCE($4, required),
         active      = COALESCE($5, active),
         field_order = COALESCE($6, field_order)
     WHERE id = $7 RETURNING *`,
    [fieldLabel ?? null, fieldType ?? null, section ?? null, required ?? null, active ?? null, fieldOrder ?? null, id]
  );
  res.json(rows[0]);
}));

// DELETE /admin/resume-template/:id
router.delete("/admin/resume-template/:id", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  await db.query(`DELETE FROM resume_template_fields WHERE id = $1`, [id]);
  res.json({ message: "Field removed" });
}));

// GET /admin/students/:id/resume
router.get("/admin/students/:id/resume", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const { rows: uRows } = await db.query(
    `SELECT u.name, u.email, s.branch, s.cgpa, s.skills, s.projects, s.profile_json,
            s.degree_level, s.batch, s.passport_photo
     FROM users u JOIN students s ON u.id = s.user_id WHERE u.id = $1`,
    [id]
  );
  if (!uRows.length) return res.status(404).json({ message: "Student not found" });
  const r = uRows[0];
  const profileData = { name: r.name, email: r.email, branch: r.branch, cgpa: r.cgpa,
    skills: r.skills, projects: r.projects,
    degree_level: r.degree_level, batch: r.batch, passport_photo: r.passport_photo,
    ...(r.profile_json || {}) };
  const { rows: fields } = await db.query(
    `SELECT * FROM resume_template_fields WHERE active = true ORDER BY field_order ASC`
  );
  res.json({ profileData, fields });
}));

module.exports = router;
