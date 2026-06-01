// Stage advancement service.
const db = require("../db");
const email = require("./email.service");

async function recordHistory(applicationId, stageOrder, stageName, status, note) {
  await db.query(
    `INSERT INTO application_stage_history (application_id, stage_order, stage_name, status, note)
     VALUES ($1,$2,$3,$4,$5)`,
    [applicationId, stageOrder, stageName, status, note || null]
  );
}

async function bumpJobActivity(jobId) {
  await db.query(`UPDATE jobs SET last_activity_at = NOW() WHERE id=$1`, [jobId]);
}

async function qualifyStudents(jobId, stageOrder, studentUserIds, senderUserId, { note } = {}) {
  if (!studentUserIds?.length) return;
  const { rows: jobRows } = await db.query(`SELECT stages FROM jobs WHERE id=$1`, [jobId]);
  const stages = jobRows[0]?.stages || [];
  const stage = stages.find((s) => s.order === stageOrder);
  const stageName = stage?.name || `Stage ${stageOrder}`;

  const { rows: apps } = await db.query(
    `UPDATE applications
        SET stage_status='qualified'
      WHERE job_id=$1 AND current_stage_order=$2 AND student_user_id = ANY($3::int[])
      RETURNING id`,
    [jobId, stageOrder, studentUserIds]
  );
  for (const a of apps) {
    await recordHistory(a.id, stageOrder, stageName, "qualified", note);
    try { await email.sendStageUpdateEmail(a.id, "qualified", note, senderUserId); } catch {}
  }
  await bumpJobActivity(jobId);
}

async function rejectStudents(jobId, stageOrder, studentUserIds, senderUserId, { note } = {}) {
  if (!studentUserIds?.length) return;
  const { rows: jobRows } = await db.query(`SELECT stages FROM jobs WHERE id=$1`, [jobId]);
  const stages = jobRows[0]?.stages || [];
  const stage = stages.find((s) => s.order === stageOrder);
  const stageName = stage?.name || `Stage ${stageOrder}`;

  const { rows: apps } = await db.query(
    `UPDATE applications
        SET stage_status='rejected'
      WHERE job_id=$1 AND current_stage_order=$2 AND student_user_id = ANY($3::int[])
      RETURNING id`,
    [jobId, stageOrder, studentUserIds]
  );
  for (const a of apps) {
    await recordHistory(a.id, stageOrder, stageName, "rejected", note);
    try { await email.sendStageUpdateEmail(a.id, "rejected", note, senderUserId); } catch {}
  }
  await bumpJobActivity(jobId);
}

// Move qualified students of stage N into stage N+1 as in_progress.
// If N is the last stage, mark final_stage_done and optionally send accepted message.
async function advanceToNextStage(jobId, stageOrder, senderUserId, { nextDate } = {}) {
  const { rows: jobRows } = await db.query(`SELECT stages FROM jobs WHERE id=$1`, [jobId]);
  const stages = jobRows[0]?.stages || [];
  const isLast = !stages.find((s) => s.order === stageOrder + 1);

  if (isLast) {
    const { rows: qualified } = await db.query(
      `SELECT id FROM applications
        WHERE job_id=$1 AND current_stage_order=$2 AND stage_status='qualified'`,
      [jobId, stageOrder]
    );
    await db.query(
      `UPDATE applications SET stage_status='accepted'
        WHERE job_id=$1 AND current_stage_order=$2 AND stage_status='qualified'`,
      [jobId, stageOrder]
    );
    await db.query(`UPDATE jobs SET final_stage_done=true, last_activity_at=NOW() WHERE id=$1`, [jobId]);
    // Mark students as placed, set placed_band
    const { rows: jobInfo } = await db.query(`SELECT id, ctc_lpa, company_user_id FROM jobs WHERE id=$1`, [jobId]);
    const job = jobInfo[0];
    const { getBandForCtc } = require("./eligibility.service");
    const band = await getBandForCtc(job?.ctc_lpa);
    if (job) {
      const { rows: appRows } = await db.query(
        `SELECT student_user_id FROM applications WHERE job_id=$1 AND stage_status='accepted'`,
        [jobId]
      );
      for (const a of appRows) {
        await db.query(
          `UPDATE students SET placement_status='placed', placed_band=$1, placed_company_id=$2 WHERE user_id=$3`,
          [band?.band_name || null, job.company_user_id, a.student_user_id]
        );
      }
    }
    for (const a of qualified) {
      try { await email.sendAcceptedMessage(a.id, senderUserId); } catch {}
    }
    return { advanced: 0, completed: true };
  }

  const { rows: result } = await db.query(
    `UPDATE applications
        SET current_stage_order = current_stage_order + 1,
            stage_status = 'in_progress'
      WHERE job_id=$1 AND current_stage_order=$2 AND stage_status='qualified'
      RETURNING id`,
    [jobId, stageOrder]
  );
  await bumpJobActivity(jobId);

  if (nextDate) {
    const runAt = new Date(new Date(nextDate).getTime() - 4 * 60 * 60 * 1000);
    await db.query(
      `INSERT INTO stage_reminders (job_id, stage_order, kind, run_at, payload)
       VALUES ($1, $2, 'stage_next_4h', $3, $4)`,
      [jobId, stageOrder + 1, runAt, JSON.stringify({ next_date: nextDate })]
    );
  }
  return { advanced: result.length, completed: false };
}

// Bulk: identifiers (USNs / emails / numeric user_ids) are qualified at this
// stage. Every other student currently sitting at this stage is rejected and
// emailed an auto-rejection. Returns counts + unmatched identifiers.
async function bulkQualifyAndRejectRest(jobId, stageOrder, identifiers, senderUserId, { note, rejectNote } = {}) {
  const cleaned = (identifiers || [])
    .map((v) => String(v || "").trim())
    .filter(Boolean);
  if (!cleaned.length) return { qualified: 0, rejected: 0, unmatched: [] };

  // Resolve identifiers to student_user_ids that are currently at this stage.
  const numericIds = cleaned.filter((v) => /^\d+$/.test(v)).map(Number);
  const usns = cleaned.filter((v) => !/^\d+$/.test(v) && !v.includes("@")).map((v) => v.toUpperCase());
  const emails = cleaned.filter((v) => v.includes("@")).map((v) => v.toLowerCase());

  const { rows: matchRows } = await db.query(
    `SELECT DISTINCT u.id AS user_id, u.email, s.usn
       FROM applications a
       JOIN users u ON u.id = a.student_user_id
       LEFT JOIN students s ON s.user_id = u.id
      WHERE a.job_id = $1
        AND a.current_stage_order = $2
        AND (
          u.id = ANY($3::int[])
          OR LOWER(u.email) = ANY($4::text[])
          OR UPPER(s.usn)   = ANY($5::text[])
        )`,
    [jobId, stageOrder, numericIds, emails, usns]
  );
  const matchedUserIds = matchRows.map((r) => r.user_id);
  const matchedSet = new Set([
    ...matchRows.map((r) => String(r.user_id)),
    ...matchRows.map((r) => (r.email || "").toLowerCase()),
    ...matchRows.map((r) => (r.usn || "").toUpperCase()),
  ]);
  const unmatched = cleaned.filter((v) => {
    const candidates = [v, v.toLowerCase(), v.toUpperCase()];
    return !candidates.some((c) => matchedSet.has(c));
  });

  // Qualify matched
  await qualifyStudents(jobId, stageOrder, matchedUserIds, senderUserId, { note });

  // Reject everyone else still at this stage (i.e. anyone whose stage_status is
  // not 'qualified' after the qualify pass)
  const { rows: othersRows } = await db.query(
    `SELECT student_user_id FROM applications
      WHERE job_id=$1 AND current_stage_order=$2 AND stage_status <> 'qualified'`,
    [jobId, stageOrder]
  );
  const othersIds = othersRows.map((r) => r.student_user_id);
  await rejectStudents(jobId, stageOrder, othersIds, senderUserId,
    { note: rejectNote || note || "Not shortlisted for the next stage." });

  return { qualified: matchedUserIds.length, rejected: othersIds.length, unmatched };
}

module.exports = {
  qualifyStudents,
  rejectStudents,
  advanceToNextStage,
  bulkQualifyAndRejectRest,
};
