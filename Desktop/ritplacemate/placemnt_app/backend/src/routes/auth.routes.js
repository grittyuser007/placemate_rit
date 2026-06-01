const { Router } = require("express");
const bcrypt = require("bcryptjs");
const db = require("../db");
const { authRequired } = require("../middleware");
const { VALID_ROLES } = require("../config/constants");
const { signToken } = require("../utils/token");
const { sendMail } = require("../utils/email");
const gmail = require("../utils/gmail");

const router = Router();

// ---------- Gmail OAuth ----------
router.get("/auth/gmail/start", authRequired, (req, res) => {
  const url = gmail.getAuthUrl(String(req.user.id));
  if (!url) return res.status(503).json({ message: "Gmail OAuth not configured. Set GOOGLE_CLIENT_ID/SECRET." });
  res.json({ url });
});

router.get("/auth/gmail/callback", async (req, res) => {
  try {
    const code = String(req.query.code || "");
    const state = String(req.query.state || "");
    const userId = Number(state);
    if (!code || !userId) return res.status(400).send("Missing code/state");
    const { tokens, email } = await gmail.exchangeCodeForTokens(code);
    await gmail.saveCredentials(userId, email, tokens);
    const back = process.env.FRONTEND_URL || "http://localhost:5173";
    res.redirect(`${back}/settings?gmail=connected`);
  } catch (e) {
    res.status(500).send("Gmail connect failed: " + e.message);
  }
});

router.get("/auth/gmail/status", authRequired, async (req, res) => {
  const row = await gmail.getCredentialsRow(req.user.id);
  res.json({ connected: !!row, email: row?.email || null });
});

router.post("/auth/register", async (req, res) => {
  try {
    const { email, password, role, name } = req.body;
    if (!email || !password || !role || !name) {
      return res.status(400).json({ message: "Missing required fields" });
    }

    if (!VALID_ROLES.includes(role)) {
      return res.status(400).json({ message: "Invalid role" });
    }

    const hash = await bcrypt.hash(password, 10);
    const { rows } = await db.query(
      `INSERT INTO users (email, password_hash, role, name)
       VALUES ($1, $2, $3, $4)
       RETURNING id, email, role, name`,
      [email, hash, role, name]
    );

    const user = rows[0];
    if (role === "student") {
      await db.query(
        `INSERT INTO students (user_id, branch, cgpa, skills, projects)
         VALUES ($1, '', 0, '', '')
         ON CONFLICT (user_id) DO NOTHING`,
        [user.id]
      );
    }

    if (role === "company") {
      await db.query(
        `INSERT INTO companies (user_id, company_name, description)
         VALUES ($1, $2, '')
         ON CONFLICT (user_id) DO NOTHING`,
        [user.id, `${name} Pvt Ltd`]
      );
    }

    return res.status(201).json({ token: signToken(user), user });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

router.post("/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const { rows } = await db.query(`SELECT * FROM users WHERE email = $1`, [email]);
    const user = rows[0];
    if (!user) return res.status(401).json({ message: "Invalid credentials" });

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ message: "Invalid credentials" });

    const safe = { id: user.id, email: user.email, role: user.role, name: user.name };
    return res.json({
      token: signToken(safe),
      user: safe,
      must_change_password: Boolean(user.must_change_password),
    });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

router.post("/auth/change-password", authRequired, async (req, res) => {
  const newPassword = String((req.body && req.body.newPassword) || "");
  if (newPassword.length < 6) {
    return res.status(400).json({ message: "Password must be at least 6 characters." });
  }
  const hash = await bcrypt.hash(newPassword, 10);
  await db.query(
    `UPDATE users SET password_hash = $1, must_change_password = false WHERE id = $2`,
    [hash, req.user.id]
  );

  try {
    const { rows: ur } = await db.query(`SELECT name, email FROM users WHERE id = $1`, [req.user.id]);
    if (ur.length && ur[0].email) {
      await sendMail({
        to: ur[0].email,
        subject: "Your placement portal password was changed",
        text:
          `Hello ${ur[0].name},\n\n` +
          `This is a confirmation that your placement portal password was just changed.\n` +
          `If this was not you, contact the placement office immediately.\n\n` +
          `Regards,\nPlacement Cell`,
      });
    }
  } catch (err) {
    console.error("password-change mail failed:", err.message);
  }

  res.json({ message: "Password updated." });
});

module.exports = router;
