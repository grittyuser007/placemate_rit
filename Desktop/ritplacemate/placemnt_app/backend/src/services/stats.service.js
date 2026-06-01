// Configurable placement statistics.
const db = require("../db");

async function totals() {
  const { rows: stu } = await db.query(`SELECT COUNT(*)::int AS n FROM students`);
  const { rows: comp } = await db.query(
    `SELECT COUNT(DISTINCT company_user_id)::int AS n FROM jobs WHERE status='published'`
  );
  const { rows: placed } = await db.query(
    `SELECT COUNT(*)::int AS n FROM students WHERE placement_status='placed'`
  );
  return {
    students: stu[0].n,
    companies_visited: comp[0].n,
    placed: placed[0].n,
  };
}

async function placedByBranch() {
  const { rows } = await db.query(
    `SELECT COALESCE(branch,'(unknown)') AS branch, COUNT(*)::int AS placed
       FROM students WHERE placement_status='placed' GROUP BY branch ORDER BY branch`
  );
  return rows;
}

async function placedByCgpaBucket() {
  const { rows } = await db.query(
    `SELECT bucket, COUNT(*)::int AS placed FROM (
       SELECT CASE
         WHEN cgpa >= 9 THEN '9+'
         WHEN cgpa >= 8 THEN '8-9'
         WHEN cgpa >= 7 THEN '7-8'
         ELSE '<7'
       END AS bucket
       FROM students WHERE placement_status='placed'
     ) x GROUP BY bucket ORDER BY bucket`
  );
  return rows;
}

async function placedByBand() {
  const { rows } = await db.query(
    `SELECT COALESCE(placed_band,'(none)') AS band, COUNT(*)::int AS placed
       FROM students WHERE placement_status='placed' GROUP BY placed_band ORDER BY band`
  );
  return rows;
}

async function placedByCompany() {
  const { rows } = await db.query(
    `SELECT c.company_name AS company, COUNT(*)::int AS placed
       FROM students s JOIN companies c ON c.user_id = s.placed_company_id
      WHERE s.placement_status='placed'
      GROUP BY c.company_name ORDER BY placed DESC`
  );
  return rows;
}

async function companiesVisitedLast6Months() {
  const { rows } = await db.query(
    `SELECT TO_CHAR(date_trunc('month', published_at), 'YYYY-MM') AS month,
            COUNT(DISTINCT company_user_id)::int AS companies
       FROM jobs
      WHERE published_at >= NOW() - INTERVAL '6 months' AND status='published'
      GROUP BY month ORDER BY month`
  );
  return rows;
}

module.exports = {
  totals,
  placedByBranch,
  placedByCgpaBucket,
  placedByBand,
  placedByCompany,
  companiesVisitedLast6Months,
};
