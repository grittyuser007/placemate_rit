// Higher-level job lifecycle service (publish + eligibility snapshot).
const db = require("../db");
const { eligibleStudentsForJob } = require("./eligibility.service");
const email = require("./email.service");

async function publishJob(jobId, senderUserId) {
  const { rows } = await db.query(`SELECT * FROM jobs WHERE id=$1`, [jobId]);
  const job = rows[0];
  if (!job) throw new Error("Job not found");
  if (job.status === "published") return { alreadyPublished: true, recipients: 0 };

  await db.query(
    `UPDATE jobs SET status='published', published_at=NOW(), last_activity_at=NOW() WHERE id=$1`,
    [jobId]
  );

  const recipients = await eligibleStudentsForJob(job);
  try {
    await email.sendJobPublishedEmail(jobId, recipients, senderUserId);
  } catch (e) {
    console.warn(`[publishJob] email batch failed:`, e.message);
  }

  // First-stage deadline-day reminder (scheduled at 09:00 on deadline date)
  const stages = job.stages || [];
  const first = stages.find((s) => s.order === 1);
  if (first?.deadline) {
    const runAt = new Date(first.deadline);
    runAt.setHours(9, 0, 0, 0);
    await db.query(
      `INSERT INTO stage_reminders (job_id, stage_order, kind, run_at, payload)
       VALUES ($1, 1, 'deadline_day', $2, '{}'::jsonb)`,
      [jobId, runAt]
    );
  }

  return { alreadyPublished: false, recipients: recipients.length };
}

module.exports = { publishJob };
