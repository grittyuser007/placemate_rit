const db = require("../db");

async function getBandForCtc(ctc) {
  const value = Number(ctc || 0);
  const { rows } = await db.query(
    `SELECT id, band_name, min_cgpa, cgpa_tolerance, min_ctc, max_ctc, offers_allowed
     FROM placement_bands
     WHERE $1 >= min_ctc
       AND (max_ctc IS NULL OR $1 < max_ctc)
     ORDER BY min_ctc DESC
     LIMIT 1`,
    [value]
  );
  return rows[0] || null;
}

async function countExistingOffersInBand(studentId, band, { excludeApplicationId = null } = {}) {
  if (!band) return 0;
  const params = [studentId, Number(band.min_ctc || 0)];
  let maxClause = "";
  if (band.max_ctc != null) {
    params.push(Number(band.max_ctc));
    maxClause = `AND j.ctc_lpa < $${params.length}`;
  }
  let excludeClause = "";
  if (excludeApplicationId != null) {
    params.push(Number(excludeApplicationId));
    excludeClause = `AND a.id <> $${params.length}`;
  }
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n
     FROM applications a
     JOIN jobs j ON j.id = a.job_id
     WHERE a.student_user_id = $1
       AND a.stage_status = 'accepted'
       AND j.status = 'published'
       AND j.ctc_lpa >= $2
       ${maxClause}
       ${excludeClause}`,
    params
  );
  return rows[0]?.n || 0;
}

async function checkBandOfferAvailability(studentId, jobId, { excludeApplicationId = null } = {}) {
  const { rows: jobRows } = await db.query(
    `SELECT id, ctc_lpa, status FROM jobs WHERE id = $1`,
    [jobId]
  );
  const job = jobRows[0];
  if (!job) return { ok: false, reason: "Job not found", band: null };

  const ctc = Number(job.ctc_lpa || 0);
  if (ctc <= 0) return { ok: true, reason: "", band: null };

  const band = await getBandForCtc(ctc);
  if (!band) return { ok: true, reason: "", band: null };

  const used = await countExistingOffersInBand(studentId, band, { excludeApplicationId });
  const cap = Number(band.offers_allowed || 0);
  if (cap > 0 && used >= cap) {
    const rangeText = band.max_ctc == null
      ? `above ${Number(band.min_ctc)} LPA`
      : `${Number(band.min_ctc)}–${Number(band.max_ctc)} LPA`;
    return {
      ok: false,
      reason: cap === 1
        ? `You already have an offer in the ${band.band_name} band (${rangeText}). Each student can accept only 1 offer in this CTC band.`
        : `You have reached the limit of ${cap} offers in the ${band.band_name} band (${rangeText}).`,
      band,
    };
  }
  return { ok: true, reason: "", band };
}

async function ensureRoleProfile(client, user, meta = {}) {
  if (user.role === "student") {
    await client.query(
      `INSERT INTO students (user_id, branch, cgpa, skills, projects)
       VALUES ($1, '', 0, '', '')
       ON CONFLICT (user_id) DO NOTHING`,
      [user.id]
    );
    return;
  }
  if (user.role === "company") {
    const companyName = (meta.companyName || `${user.name} Pvt Ltd`).trim();
    const description = (meta.companyDescription || "").trim();
    await client.query(
      `INSERT INTO companies (user_id, company_name, description)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id)
       DO UPDATE SET
         company_name = COALESCE(NULLIF($2, ''), companies.company_name),
         description = COALESCE($3, companies.description)`,
      [user.id, companyName, description]
    );
  }
}

// Returns student rows eligible for a given job:
//  - branch in branch_filter (if specified)
//  - cgpa >= job.min_cgpa - band.cgpa_tolerance (when band defined)
//  - batch in eligible_batches (csv) when specified
//  - excludes students already at offer cap for the job's band
async function eligibleStudentsForJob(jobRow) {
  const branches = Array.isArray(jobRow.branch_filter) ? jobRow.branch_filter : [];
  const batches = String(jobRow.eligible_batches || "")
    .split(",").map((s) => s.trim()).filter(Boolean);
  const band = await getBandForCtc(jobRow.ctc_lpa);
  const minCgpa = Math.max(0, Number(jobRow.min_cgpa || 0) - Number(band?.cgpa_tolerance || 0));

  const params = [minCgpa];
  let branchClause = "";
  if (branches.length) {
    params.push(branches);
    branchClause = `AND s.branch = ANY($${params.length}::text[])`;
  }
  let batchClause = "";
  if (batches.length) {
    params.push(batches);
    batchClause = `AND s.batch = ANY($${params.length}::text[])`;
  }
  const { rows } = await db.query(
    `SELECT u.id AS user_id, u.name, u.email, s.branch, s.cgpa, s.batch, s.placement_status, s.usn
       FROM users u
       JOIN students s ON s.user_id = u.id
      WHERE u.role = 'student'
        AND COALESCE(s.cgpa, 0) >= $1
        ${branchClause}
        ${batchClause}`,
    params
  );

  // Hard-block students at band cap
  const filtered = [];
  for (const r of rows) {
    if (band) {
      const used = await countExistingOffersInBand(r.user_id, band);
      if (Number(band.offers_allowed || 0) > 0 && used >= Number(band.offers_allowed)) continue;
    }
    filtered.push(r);
  }
  return filtered;
}

module.exports = {
  getBandForCtc,
  countExistingOffersInBand,
  checkBandOfferAvailability,
  ensureRoleProfile,
  eligibleStudentsForJob,
};
