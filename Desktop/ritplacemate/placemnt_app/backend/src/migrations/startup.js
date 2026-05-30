const db = require("../db");

async function runMigrations() {
  await db.query(
    `CREATE TABLE IF NOT EXISTS job_assessment_templates (
       id SERIAL PRIMARY KEY,
       job_id INTEGER UNIQUE NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
       questions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
       enabled BOOLEAN NOT NULL DEFAULT false,
       source TEXT DEFAULT 'claude',
       generated_at TIMESTAMP NOT NULL DEFAULT NOW(),
       enabled_at TIMESTAMP
     )`
  );
  console.log("[DB] job_assessment_templates table is ready");

  await db.query(
    `CREATE TABLE IF NOT EXISTS interview_session_analyses (
       id SERIAL PRIMARY KEY,
       application_id INTEGER UNIQUE NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
       job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
       student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       company_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       qa_history_json JSONB NOT NULL DEFAULT '[]'::jsonb,
       final_feedback TEXT,
       summary TEXT,
       recommendation TEXT DEFAULT 'review',
       analysis_json JSONB NOT NULL DEFAULT '{}'::jsonb,
       source TEXT DEFAULT 'claude_analysis',
       completed_at TIMESTAMP NOT NULL DEFAULT NOW()
     )`
  );
  console.log("[DB] interview_session_analyses table is ready");

  await db.query(
    `CREATE TABLE IF NOT EXISTS interview_live_sessions (
       application_id INTEGER PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
       job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
       student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       history_json JSONB NOT NULL DEFAULT '[]'::jsonb,
       current_question TEXT NOT NULL DEFAULT '',
       updated_at TIMESTAMP NOT NULL DEFAULT NOW()
     )`
  );
  console.log("[DB] interview_live_sessions table is ready");

  await db.query(
    `CREATE TABLE IF NOT EXISTS semantic_job_matches (
       student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
       content_hash TEXT NOT NULL,
       match_percent INTEGER NOT NULL DEFAULT 0,
       matched_skills JSONB NOT NULL DEFAULT '[]'::jsonb,
       missing_skills JSONB NOT NULL DEFAULT '[]'::jsonb,
       summary TEXT NOT NULL DEFAULT '',
       recommendation TEXT NOT NULL DEFAULT '',
       updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
       PRIMARY KEY (student_user_id, job_id)
     )`
  );
  console.log("[DB] semantic_job_matches table is ready");

  await db.query(`ALTER TABLE students ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'approved'`);
  await db.query(`ALTER TABLE students ADD COLUMN IF NOT EXISTS verification_notes TEXT NOT NULL DEFAULT ''`);
  await db.query(`UPDATE students SET verification_status = 'approved', verification_notes = ''`);
  console.log("[DB] students verification columns ready");

  await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS ctc_lpa NUMERIC(6,2) DEFAULT 0`);
  await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'approved'`);
  await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS approval_notes TEXT NOT NULL DEFAULT ''`);
  await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS approved_at TIMESTAMP`);
  await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL`);
  console.log("[DB] jobs ctc/status columns ready");

  await db.query(`ALTER TABLE placement_bands ADD COLUMN IF NOT EXISTS min_ctc NUMERIC(6,2) NOT NULL DEFAULT 0`);
  await db.query(`ALTER TABLE placement_bands ADD COLUMN IF NOT EXISTS max_ctc NUMERIC(6,2)`);
  await db.query(`ALTER TABLE placement_bands ADD COLUMN IF NOT EXISTS offers_allowed INTEGER NOT NULL DEFAULT 1`);
  await db.query(
    `INSERT INTO placement_bands (band_name, min_cgpa, min_ctc, max_ctc, offers_allowed)
     VALUES
       ('Below 10 LPA',  0, 0,  10,    1),
       ('10 to 20 LPA',  0, 10, 20,    1),
       ('Above 20 LPA',  0, 20, NULL,  1)
     ON CONFLICT (band_name) DO NOTHING`
  );
  console.log("[DB] placement_bands ctc columns + defaults ready");

  await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS internship_stipend NUMERIC(10,2)`);
  await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS degree_level TEXT`);
  await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS eligible_batches TEXT`);
  await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS jd_doc TEXT`);
  await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS jd_doc_name TEXT`);
  await db.query(`ALTER TABLE students ADD COLUMN IF NOT EXISTS degree_level TEXT`);
  await db.query(`ALTER TABLE students ADD COLUMN IF NOT EXISTS batch TEXT`);
  await db.query(`ALTER TABLE students ADD COLUMN IF NOT EXISTS passport_photo TEXT`);
  await db.query(
    `CREATE TABLE IF NOT EXISTS senior_feedback (
       id SERIAL PRIMARY KEY,
       author_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
       author_name TEXT NOT NULL,
       batch TEXT,
       company TEXT,
       content TEXT NOT NULL,
       created_at TIMESTAMP DEFAULT NOW()
     )`
  );
  await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false`);
  await db.query(
    `CREATE TABLE IF NOT EXISTS public_feedback (
       id SERIAL PRIMARY KEY,
       author_name TEXT NOT NULL,
       email TEXT,
       batch TEXT,
       company TEXT,
       placement_rating INTEGER,
       app_rating INTEGER,
       placement_feedback TEXT,
       app_feedback TEXT,
       created_at TIMESTAMP DEFAULT NOW()
     )`
  );
  console.log("[DB] job/student extension columns + senior_feedback ready");
}

module.exports = { runMigrations };
