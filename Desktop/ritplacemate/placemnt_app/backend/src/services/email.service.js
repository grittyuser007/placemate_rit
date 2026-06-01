// Email service. All sender resolution goes through utils/gmail.sendMailAs.
const db = require("../db");
const { sendMailAs } = require("../utils/gmail");

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function getJob(jobId) {
  const { rows } = await db.query(`SELECT * FROM jobs WHERE id=$1`, [jobId]);
  return rows[0] || null;
}

async function getCompany(companyUserId) {
  const { rows } = await db.query(
    `SELECT c.company_name, u.name AS contact_name, u.email AS contact_email
       FROM companies c JOIN users u ON u.id = c.user_id WHERE c.user_id=$1`,
    [companyUserId]
  );
  return rows[0] || null;
}

async function appLink(path) {
  const base = process.env.FRONTEND_URL || "http://localhost:5173";
  return `${base}${path.startsWith("/") ? path : "/" + path}`;
}

async function sendJobPublishedEmail(jobId, recipients, senderUserId) {
  const job = await getJob(jobId);
  if (!job || !recipients?.length) return;
  const company = await getCompany(job.company_user_id);
  const link = await appLink(`/student/jobs/${jobId}`);
  const html = `
    <h2>${escapeHtml(company?.company_name || "Recruiter")} is hiring: ${escapeHtml(job.title)}</h2>
    <p><b>CTC:</b> ${escapeHtml(job.ctc_lpa || "TBD")} LPA &nbsp; <b>Location:</b> ${escapeHtml(job.location || "")}</p>
    <h3>Job Description</h3>
    <pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(job.jd_full || job.description)}</pre>
    <p><a href="${link}">Open application in PlaceMate</a></p>`;
  for (const r of recipients) {
    await sendMailAs(senderUserId, {
      to: r.email,
      subject: `[PlaceMate] ${company?.company_name || "Recruiter"} — ${job.title}`,
      html,
    });
  }
}

async function sendStageUpdateEmail(applicationId, status, note, senderUserId) {
  const { rows } = await db.query(
    `SELECT a.*, u.email, u.name, j.title, j.stages, j.company_user_id, j.id AS job_id
       FROM applications a
       JOIN users u ON u.id = a.student_user_id
       JOIN jobs j ON j.id = a.job_id
      WHERE a.id=$1`, [applicationId]);
  const app = rows[0];
  if (!app) return;
  const stage = (app.stages || []).find((s) => s.order === app.current_stage_order) || { name: `Stage ${app.current_stage_order}` };
  const subject = status === "qualified"
    ? `[PlaceMate] You are shortlisted for ${stage.name} — ${app.title}`
    : status === "rejected"
      ? `[PlaceMate] Update on your application — ${app.title}`
      : `[PlaceMate] Application update — ${app.title}`;
  const link = await appLink(`/student/jobs/${app.job_id}`);
  const html = `
    <p>Hi ${escapeHtml(app.name)},</p>
    <p>Your application for <b>${escapeHtml(app.title)}</b> has been updated:</p>
    <p><b>Stage:</b> ${escapeHtml(stage.name)} &nbsp; <b>Status:</b> ${escapeHtml(status)}</p>
    ${note ? `<p>${escapeHtml(note)}</p>` : ""}
    <p><a href="${link}">View in PlaceMate</a></p>`;
  await sendMailAs(senderUserId, { to: app.email, subject, html });
}

async function sendStageReminderEmail(jobId, stageOrder, payload) {
  const job = await getJob(jobId);
  if (!job) return;
  const stage = (job.stages || []).find((s) => s.order === stageOrder);
  if (!stage) return;
  const { rows } = await db.query(
    `SELECT u.email, u.name FROM applications a
       JOIN users u ON u.id = a.student_user_id
      WHERE a.job_id=$1 AND a.current_stage_order=$2 AND a.stage_status='qualified'`,
    [jobId, stageOrder]
  );
  if (!rows.length) return;
  const link = await appLink(`/student/jobs/${jobId}`);
  for (const r of rows) {
    await sendMailAs(null, {
      to: r.email,
      subject: `[PlaceMate] Reminder: ${stage.name} in ~4 hours — ${job.title}`,
      html: `<p>Hi ${escapeHtml(r.name)},</p>
             <p>This is a reminder that <b>${escapeHtml(stage.name)}</b> for <b>${escapeHtml(job.title)}</b> is starting soon${payload?.next_date ? ` (${escapeHtml(payload.next_date)})` : ""}.</p>
             <p><a href="${link}">Open in PlaceMate</a></p>`,
    });
  }
}

async function sendDeadlineDayReminderEmail(jobId, stageOrder, _payload) {
  const job = await getJob(jobId);
  if (!job) return;
  // Eligible students who have not yet applied
  const { eligibleStudentsForJob } = require("./eligibility.service");
  const eligible = await eligibleStudentsForJob(job);
  if (!eligible.length) return;
  const { rows: applied } = await db.query(
    `SELECT student_user_id FROM applications WHERE job_id=$1`, [jobId]);
  const appliedSet = new Set(applied.map((r) => r.student_user_id));
  const targets = eligible.filter((s) => !appliedSet.has(s.user_id));
  const link = await appLink(`/student/jobs/${jobId}`);
  for (const t of targets) {
    await sendMailAs(null, {
      to: t.email,
      subject: `[PlaceMate] Today is the last day to apply — ${job.title}`,
      html: `<p>Hi ${escapeHtml(t.name)},</p>
             <p>The application deadline for <b>${escapeHtml(job.title)}</b> is today.</p>
             <p><a href="${link}">Apply now</a></p>`,
    });
  }
}

async function sendWeeklyReportEmail() {
  const { rows: updates } = await db.query(
    `SELECT j.id, j.title, j.last_activity_at, c.company_name
       FROM jobs j
       LEFT JOIN companies c ON c.user_id = j.company_user_id
      WHERE j.status='published'
        AND j.last_activity_at >= NOW() - INTERVAL '7 days'
      ORDER BY j.last_activity_at DESC`
  );
  const { rows: placementUsers } = await db.query(
    `SELECT email, name FROM users WHERE role IN ('placement_dept','admin')`);
  if (!placementUsers.length) return;
  const html = `
    <h2>Weekly company-update report</h2>
    ${updates.length === 0
      ? "<p>No updates in the last 7 days.</p>"
      : `<ul>${updates.map((u) => `<li><b>${escapeHtml(u.company_name || "")}</b> — ${escapeHtml(u.title)} — updated ${escapeHtml(new Date(u.last_activity_at).toLocaleString())}</li>`).join("")}</ul>`}`;
  for (const p of placementUsers) {
    await sendMailAs(null, {
      to: p.email,
      subject: `[PlaceMate] Weekly company report`,
      html,
    });
  }
}

async function sendGroupMail({ recipients, subject, html, senderUserId }) {
  for (const r of recipients) {
    await sendMailAs(senderUserId, { to: r.email, subject, html });
  }
}

async function sendAcceptedMessage(applicationId, senderUserId) {
  const { rows } = await db.query(
    `SELECT a.*, u.email, u.name, j.title, j.accepted_message
       FROM applications a
       JOIN users u ON u.id = a.student_user_id
       JOIN jobs j ON j.id = a.job_id
      WHERE a.id=$1`, [applicationId]);
  const app = rows[0];
  if (!app || !app.accepted_message) return;
  await sendMailAs(senderUserId, {
    to: app.email,
    subject: `[PlaceMate] Congratulations — ${app.title}`,
    html: `<p>Hi ${escapeHtml(app.name)},</p><p>${escapeHtml(app.accepted_message)}</p>`,
  });
}

module.exports = {
  sendJobPublishedEmail,
  sendStageUpdateEmail,
  sendStageReminderEmail,
  sendDeadlineDayReminderEmail,
  sendWeeklyReportEmail,
  sendGroupMail,
  sendAcceptedMessage,
};
