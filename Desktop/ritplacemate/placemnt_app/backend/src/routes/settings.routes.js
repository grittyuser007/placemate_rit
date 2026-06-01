const { Router } = require("express");
const db = require("../db");
const { authRequired, requireRole, asyncHandler } = require("../middleware");
const { PLACEMENT_ROLES } = require("../config/constants");

const router = Router();

router.get("/settings", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  const { rows } = await db.query(`SELECT key, value FROM settings`);
  const obj = {};
  for (const r of rows) obj[r.key] = r.value;
  res.json(obj);
}));

router.put("/settings/:key", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  await db.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()`,
    [req.params.key, JSON.stringify(req.body?.value)]
  );
  res.json({ ok: true });
}));

// Bands CRUD
router.get("/settings/bands", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (_req, res) => {
  const { rows } = await db.query(`SELECT * FROM placement_bands ORDER BY min_ctc`);
  res.json(rows);
}));

router.post("/settings/bands", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const { band_name, min_cgpa, cgpa_tolerance, min_ctc, max_ctc, offers_allowed } = req.body || {};
  const { rows } = await db.query(
    `INSERT INTO placement_bands (band_name, min_cgpa, cgpa_tolerance, min_ctc, max_ctc, offers_allowed)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [band_name, Number(min_cgpa) || 0, Number(cgpa_tolerance) || 0, Number(min_ctc) || 0,
     max_ctc == null || max_ctc === "" ? null : Number(max_ctc), Number(offers_allowed) || 1]
  );
  res.status(201).json(rows[0]);
}));

router.put("/settings/bands/:id", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  const { band_name, min_cgpa, cgpa_tolerance, min_ctc, max_ctc, offers_allowed } = req.body || {};
  const { rows } = await db.query(
    `UPDATE placement_bands SET
       band_name = COALESCE($1, band_name),
       min_cgpa = COALESCE($2, min_cgpa),
       cgpa_tolerance = COALESCE($3, cgpa_tolerance),
       min_ctc = COALESCE($4, min_ctc),
       max_ctc = $5,
       offers_allowed = COALESCE($6, offers_allowed)
     WHERE id=$7 RETURNING *`,
    [band_name ?? null,
     min_cgpa == null || min_cgpa === "" ? null : Number(min_cgpa),
     cgpa_tolerance == null || cgpa_tolerance === "" ? null : Number(cgpa_tolerance),
     min_ctc == null || min_ctc === "" ? null : Number(min_ctc),
     max_ctc == null || max_ctc === "" ? null : Number(max_ctc),
     offers_allowed == null || offers_allowed === "" ? null : Number(offers_allowed),
     Number(req.params.id)]
  );
  if (!rows.length) return res.status(404).json({ message: "Band not found" });
  res.json(rows[0]);
}));

router.delete("/settings/bands/:id", authRequired, requireRole(...PLACEMENT_ROLES), asyncHandler(async (req, res) => {
  await db.query(`DELETE FROM placement_bands WHERE id=$1`, [Number(req.params.id)]);
  res.json({ ok: true });
}));

module.exports = router;
