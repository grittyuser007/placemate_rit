// Lightweight scheduler — 5-min tick. Runs:
//  - drain stage_reminders due
//  - daily 09:00: deadline-day reminders to eligible-but-not-applied students
//  - weekly (configured day) 08:00: report to placement users
const db = require("../db");

let timer = null;
let lastDailyDate = null;
let lastWeeklyDate = null;

async function getSetting(key, fallback) {
  try {
    const { rows } = await db.query(`SELECT value FROM settings WHERE key=$1`, [key]);
    if (!rows.length) return fallback;
    return rows[0].value;
  } catch {
    return fallback;
  }
}

async function drainReminders() {
  const { rows } = await db.query(
    `SELECT * FROM stage_reminders WHERE sent=false AND run_at <= NOW() ORDER BY run_at ASC LIMIT 100`
  );
  if (!rows.length) return;
  const email = require("../services/email.service");
  for (const r of rows) {
    try {
      if (r.kind === "stage_next_4h") {
        await email.sendStageReminderEmail(r.job_id, r.stage_order, r.payload || {});
      } else if (r.kind === "deadline_day") {
        await email.sendDeadlineDayReminderEmail(r.job_id, r.stage_order, r.payload || {});
      }
      await db.query(`UPDATE stage_reminders SET sent=true WHERE id=$1`, [r.id]);
    } catch (e) {
      console.warn(`[Scheduler] reminder ${r.id} failed:`, e.message);
    }
  }
}

async function dailyDeadlineSweep() {
  // For all published, non-concluded jobs, look at stage deadlines hitting today.
  const today = new Date();
  const todayKey = today.toISOString().slice(0, 10);
  if (lastDailyDate === todayKey) return;
  // Only run at/after 09:00 local
  if (today.getHours() < 9) return;
  lastDailyDate = todayKey;

  const { rows } = await db.query(
    `SELECT id, stages FROM jobs WHERE status='published' AND final_stage_done=false`
  );
  const email = require("../services/email.service");
  for (const job of rows) {
    const stages = job.stages || [];
    for (const s of stages) {
      if (!s.deadline) continue;
      if (String(s.deadline).slice(0, 10) === todayKey && s.order === 1) {
        try {
          await email.sendDeadlineDayReminderEmail(job.id, 1, {});
        } catch (e) {
          console.warn(`[Scheduler] daily deadline sweep failed for job ${job.id}:`, e.message);
        }
      }
    }
  }
}

async function weeklyReport() {
  const today = new Date();
  const dow = today.getDay();
  const configuredDay = Number(await getSetting("weekly_report_day", 0));
  const todayKey = today.toISOString().slice(0, 10);
  if (lastWeeklyDate === todayKey) return;
  if (dow !== configuredDay) return;
  if (today.getHours() < 8) return;
  lastWeeklyDate = todayKey;
  try {
    const email = require("../services/email.service");
    await email.sendWeeklyReportEmail();
  } catch (e) {
    console.warn(`[Scheduler] weekly report failed:`, e.message);
  }
}

async function tick() {
  try {
    await drainReminders();
    await dailyDeadlineSweep();
    await weeklyReport();
  } catch (e) {
    console.warn(`[Scheduler] tick error:`, e.message);
  }
}

function start() {
  if (timer) return;
  const interval = Number(process.env.SCHEDULER_INTERVAL_MS) || 5 * 60 * 1000;
  timer = setInterval(tick, interval);
  setTimeout(tick, 5000); // warm tick after boot
  console.log(`[Scheduler] started, tick every ${interval} ms`);
}

function stop() {
  if (timer) { clearInterval(timer); timer = null; }
}

module.exports = { start, stop, tick };
