const db = require("../db");
const { matchResumeToJob, skillGap } = require("../ai");

async function buildChatbotContext(userId) {
  const [studentRows, jobRows, appRows, driveRows, statRows] = await Promise.all([
    db.query(`SELECT u.name, s.branch, s.cgpa, s.skills, s.projects
              FROM students s JOIN users u ON u.id = s.user_id
              WHERE s.user_id = $1`, [userId]),
    db.query(`SELECT j.id, j.title, j.description, j.required_skills, j.location,
                     j.min_cgpa, j.ctc_lpa, j.eligible_branches, c.company_name,
                     a.status AS application_status, a.match_percentage, a.skill_gap,
                     (a.id IS NOT NULL) AS has_applied
              FROM jobs j
              JOIN companies c ON c.user_id = j.company_user_id
              LEFT JOIN applications a ON a.job_id = j.id AND a.student_user_id = $1
              WHERE j.status = 'approved'
              ORDER BY j.created_at DESC LIMIT 20`, [userId]),
    db.query(`SELECT j.title, c.company_name, a.status
              FROM applications a
              JOIN jobs j ON j.id = a.job_id
              JOIN companies c ON c.user_id = j.company_user_id
              WHERE a.student_user_id = $1`, [userId]),
    db.query(`SELECT title, drive_date FROM drives ORDER BY drive_date ASC LIMIT 10`),
    db.query(`SELECT year, placed, total_students FROM placement_stats ORDER BY year DESC LIMIT 5`),
  ]);

  const student = studentRows.rows[0] || {};
  const studentCgpa = parseFloat(student.cgpa || 0);
  const studentBranch = (student.branch || "").toLowerCase();
  const studentSkills = student.skills || "";

  const jobs = jobRows.rows.map((j) => {
    const reasons = [];
    if (studentCgpa < Number(j.min_cgpa || 0)) reasons.push(`CGPA below ${j.min_cgpa}`);
    const branches = (j.eligible_branches || "").split(",").map((b) => b.trim().toLowerCase()).filter(Boolean);
    if (branches.length && !branches.includes(studentBranch)) reasons.push(`Branch not eligible`);
    const { percent, matchedKeywords } = matchResumeToJob(studentSkills, `${j.description} ${j.required_skills || ""}`);
    const gaps = skillGap(studentSkills, j.required_skills || "");
    return {
      title: j.title,
      company_name: j.company_name,
      required_skills: j.required_skills,
      location: j.location,
      ctc_lpa: j.ctc_lpa == null ? null : Number(j.ctc_lpa),
      isEligible: reasons.length === 0,
      ineligibilityReasons: reasons,
      matchPercentage: percent,
      skillGap: gaps,
      hasApplied: Boolean(j.has_applied),
      application_status: j.application_status || "",
    };
  });

  return {
    student,
    jobs,
    drives: driveRows.rows,
    stats: statRows.rows,
    applications: appRows.rows,
  };
}

module.exports = { buildChatbotContext };
