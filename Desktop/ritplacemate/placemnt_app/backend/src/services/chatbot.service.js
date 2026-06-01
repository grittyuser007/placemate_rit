const db = require("../db");

async function buildChatbotContext(userId) {
  const [studentRows, jobRows, appRows] = await Promise.all([
    db.query(
      `SELECT u.name, s.branch, s.cgpa, s.skills, s.projects, s.batch, s.placement_status, s.placed_band
       FROM students s JOIN users u ON u.id = s.user_id
       WHERE s.user_id = $1`,
      [userId]
    ),
    db.query(
      `SELECT j.id, j.title, j.description, j.required_skills, j.location,
              j.min_cgpa, j.ctc_lpa, j.branch_filter, j.apply_mode, j.stages,
              c.company_name,
              (a.id IS NOT NULL) AS has_applied,
              a.current_stage_order, a.stage_status
       FROM jobs j
       JOIN companies c ON c.user_id = j.company_user_id
       LEFT JOIN applications a ON a.job_id = j.id AND a.student_user_id = $1
       WHERE j.status = 'published'
       ORDER BY j.created_at DESC LIMIT 20`,
      [userId]
    ),
    db.query(
      `SELECT j.title, c.company_name, a.current_stage_order, a.stage_status
       FROM applications a
       JOIN jobs j ON j.id = a.job_id
       JOIN companies c ON c.user_id = j.company_user_id
       WHERE a.student_user_id = $1`,
      [userId]
    ),
  ]);

  const student = studentRows.rows[0] || {};
  const studentBranch = (student.branch || "").toLowerCase();

  const jobs = jobRows.rows.map((j) => {
    const reasons = [];
    if (Number(student.cgpa || 0) < Number(j.min_cgpa || 0)) reasons.push(`CGPA below ${j.min_cgpa}`);
    const branches = Array.isArray(j.branch_filter) ? j.branch_filter.map((b) => String(b).toLowerCase()) : [];
    if (branches.length && !branches.includes(studentBranch)) reasons.push(`Branch not eligible`);
    return {
      title: j.title,
      company_name: j.company_name,
      required_skills: j.required_skills,
      location: j.location,
      ctc_lpa: j.ctc_lpa == null ? null : Number(j.ctc_lpa),
      isEligible: reasons.length === 0,
      ineligibilityReasons: reasons,
      hasApplied: Boolean(j.has_applied),
      applicationStage: j.current_stage_order || null,
      stageStatus: j.stage_status || "",
    };
  });

  return {
    student,
    jobs,
    drives: [],
    stats: [],
    applications: appRows.rows,
  };
}

module.exports = { buildChatbotContext };
