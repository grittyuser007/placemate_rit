const { Router } = require("express");
const db = require("../db");
const { authRequired, requireRole } = require("../middleware");
const { PLACEMENT_ROLES } = require("../config/constants");

const router = Router();

router.get("/health", (_req, res) => {
  res.json({ ok: true, service: "placemate-backend" });
});

router.get("/resume-template", authRequired, async (_req, res) => {
  const { rows } = await db.query(
    `SELECT * FROM resume_template_fields WHERE active = true ORDER BY field_order ASC`
  );
  res.json(rows);
});

router.post("/public/feedback", async (req, res) => {
  const b = req.body || {};
  const authorName = String(b.authorName || "").trim();
  if (!authorName) return res.status(400).json({ message: "Your name is required." });
  const placementFb = String(b.placementFeedback || "").trim();
  const appFb = String(b.appFeedback || "").trim();
  if (!placementFb && !appFb) {
    return res.status(400).json({ message: "Please share feedback on at least one section." });
  }
  const clampRating = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    return Math.max(1, Math.min(5, Math.round(n)));
  };
  const { rows } = await db.query(
    `INSERT INTO public_feedback
       (author_name, email, batch, company, placement_rating, app_rating, placement_feedback, app_feedback)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, created_at`,
    [
      authorName,
      String(b.email || "").trim() || null,
      String(b.batch || "").trim() || null,
      String(b.company || "").trim() || null,
      clampRating(b.placementRating),
      clampRating(b.appRating),
      placementFb,
      appFb,
    ]
  );
  res.status(201).json({ message: "Thanks for your feedback!", id: rows[0].id });
});

router.get("/senior-feedback", authRequired, async (_req, res) => {
  const { rows } = await db.query(
    `SELECT id, author_name, batch, company, content, created_at
     FROM senior_feedback
     ORDER BY created_at DESC`
  );
  res.json(rows);
});

router.post("/senior-feedback", authRequired, requireRole("student"), async (req, res) => {
  const { content, batch, company } = req.body || {};
  if (!content || !String(content).trim()) {
    return res.status(400).json({ message: "content is required" });
  }
  const { rows: u } = await db.query(`SELECT name FROM users WHERE id = $1`, [req.user.id]);
  const authorName = (u[0] && u[0].name) || "Student";
  const { rows } = await db.query(
    `INSERT INTO senior_feedback (author_user_id, author_name, batch, company, content)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, author_name, batch, company, content, created_at`,
    [req.user.id, authorName, batch || "", company || "", String(content).trim()]
  );
  res.status(201).json(rows[0]);
});

module.exports = router;
