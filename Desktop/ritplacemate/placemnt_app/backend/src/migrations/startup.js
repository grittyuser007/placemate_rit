const db = require("../db");

// Idempotent startup migrations. Safe to re-run on every server start —
// never drops user/company/job data. Adds new columns via ALTER ... IF NOT EXISTS.
async function runMigrations() {
  // --- Core user/student/company tables ---
  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('student','admin','placement_dept','company')),
      name TEXT NOT NULL,
      must_change_password BOOLEAN NOT NULL DEFAULT false
    )`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS students (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      usn TEXT UNIQUE,
      branch TEXT,
      cgpa NUMERIC(3,2),
      tenth_percent NUMERIC(5,2),
      twelfth_percent NUMERIC(5,2),
      skills TEXT,
      certifications TEXT,
      resume_link TEXT,
      projects TEXT,
      profile_json JSONB DEFAULT '{}'::jsonb,
      degree_level TEXT,
      batch TEXT,
      passport_photo TEXT,
      verification_status TEXT NOT NULL DEFAULT 'approved',
      verification_notes TEXT NOT NULL DEFAULT '',
      placement_status TEXT NOT NULL DEFAULT 'unplaced',
      placed_band TEXT,
      placed_company_id INTEGER,
      session_id INTEGER
    )`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS companies (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      company_name TEXT NOT NULL,
      description TEXT
    )`);

  // Ensure new columns exist on legacy students tables
  const studentCols = [
    `ADD COLUMN IF NOT EXISTS usn TEXT`,
    `ADD COLUMN IF NOT EXISTS tenth_percent NUMERIC(5,2)`,
    `ADD COLUMN IF NOT EXISTS twelfth_percent NUMERIC(5,2)`,
    `ADD COLUMN IF NOT EXISTS certifications TEXT`,
    `ADD COLUMN IF NOT EXISTS resume_link TEXT`,
    `ADD COLUMN IF NOT EXISTS profile_json JSONB DEFAULT '{}'::jsonb`,
    `ADD COLUMN IF NOT EXISTS degree_level TEXT`,
    `ADD COLUMN IF NOT EXISTS batch TEXT`,
    `ADD COLUMN IF NOT EXISTS passport_photo TEXT`,
    `ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'approved'`,
    `ADD COLUMN IF NOT EXISTS verification_notes TEXT NOT NULL DEFAULT ''`,
    `ADD COLUMN IF NOT EXISTS placement_status TEXT NOT NULL DEFAULT 'unplaced'`,
    `ADD COLUMN IF NOT EXISTS placed_band TEXT`,
    `ADD COLUMN IF NOT EXISTS placed_company_id INTEGER`,
    `ADD COLUMN IF NOT EXISTS session_id INTEGER`,
  ];
  for (const c of studentCols) {
    await db.query(`ALTER TABLE students ${c}`);
  }
  await db.query(`ALTER TABLE students ADD CONSTRAINT students_usn_unique UNIQUE (usn)`).catch(() => {});

  // --- Placement bands ---
  await db.query(`
    CREATE TABLE IF NOT EXISTS placement_bands (
      id SERIAL PRIMARY KEY,
      band_name TEXT UNIQUE NOT NULL,
      min_cgpa NUMERIC(3,2) NOT NULL DEFAULT 0,
      cgpa_tolerance NUMERIC(3,2) NOT NULL DEFAULT 0,
      min_ctc NUMERIC(6,2) NOT NULL DEFAULT 0,
      max_ctc NUMERIC(6,2),
      offers_allowed INTEGER NOT NULL DEFAULT 1
    )`);
  const bandCols = [
    `ADD COLUMN IF NOT EXISTS cgpa_tolerance NUMERIC(3,2) NOT NULL DEFAULT 0`,
    `ADD COLUMN IF NOT EXISTS min_ctc NUMERIC(6,2) NOT NULL DEFAULT 0`,
    `ADD COLUMN IF NOT EXISTS max_ctc NUMERIC(6,2)`,
    `ADD COLUMN IF NOT EXISTS offers_allowed INTEGER NOT NULL DEFAULT 1`,
  ];
  for (const c of bandCols) {
    await db.query(`ALTER TABLE placement_bands ${c}`);
  }
  await db.query(`
    INSERT INTO placement_bands (band_name, min_cgpa, cgpa_tolerance, min_ctc, max_ctc, offers_allowed) VALUES
      ('Below 10 LPA', 0, 0.5, 0,  10,   1),
      ('10 to 20 LPA', 0, 0.5, 10, 20,   1),
      ('Above 20 LPA', 0, 0.5, 20, NULL, 1)
    ON CONFLICT (band_name) DO NOTHING`);

  // --- Jobs ---
  await db.query(`
    CREATE TABLE IF NOT EXISTS jobs (
      id SERIAL PRIMARY KEY,
      company_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      jd_full TEXT,
      location TEXT,
      min_cgpa NUMERIC(3,2) DEFAULT 0,
      ctc_lpa NUMERIC(6,2) DEFAULT 0,
      internship_stipend NUMERIC(10,2),
      degree_level TEXT,
      eligible_batches TEXT,
      branch_filter JSONB DEFAULT '[]'::jsonb,
      required_skills TEXT,
      stages JSONB NOT NULL DEFAULT '[]'::jsonb,
      extra_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
      apply_mode TEXT NOT NULL DEFAULT 'in_app' CHECK (apply_mode IN ('in_app','external')),
      external_url TEXT,
      accepted_message TEXT,
      jd_doc TEXT,
      jd_doc_name TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      published_at TIMESTAMP,
      last_activity_at TIMESTAMP DEFAULT NOW(),
      final_stage_done BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMP DEFAULT NOW()
    )`);
  const jobCols = [
    `ADD COLUMN IF NOT EXISTS jd_full TEXT`,
    `ADD COLUMN IF NOT EXISTS ctc_lpa NUMERIC(6,2) DEFAULT 0`,
    `ADD COLUMN IF NOT EXISTS internship_stipend NUMERIC(10,2)`,
    `ADD COLUMN IF NOT EXISTS degree_level TEXT`,
    `ADD COLUMN IF NOT EXISTS eligible_batches TEXT`,
    `ADD COLUMN IF NOT EXISTS branch_filter JSONB DEFAULT '[]'::jsonb`,
    `ADD COLUMN IF NOT EXISTS stages JSONB NOT NULL DEFAULT '[]'::jsonb`,
    `ADD COLUMN IF NOT EXISTS extra_fields JSONB NOT NULL DEFAULT '[]'::jsonb`,
    `ADD COLUMN IF NOT EXISTS apply_mode TEXT NOT NULL DEFAULT 'in_app'`,
    `ADD COLUMN IF NOT EXISTS external_url TEXT`,
    `ADD COLUMN IF NOT EXISTS accepted_message TEXT`,
    `ADD COLUMN IF NOT EXISTS jd_doc TEXT`,
    `ADD COLUMN IF NOT EXISTS jd_doc_name TEXT`,
    `ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'draft'`,
    `ADD COLUMN IF NOT EXISTS published_at TIMESTAMP`,
    `ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMP DEFAULT NOW()`,
    `ADD COLUMN IF NOT EXISTS final_stage_done BOOLEAN NOT NULL DEFAULT false`,
  ];
  for (const c of jobCols) {
    await db.query(`ALTER TABLE jobs ${c}`);
  }
  await db.query(`CREATE INDEX IF NOT EXISTS jobs_published_idx ON jobs(published_at DESC)`);
  await db.query(`CREATE INDEX IF NOT EXISTS jobs_activity_idx ON jobs(last_activity_at DESC)`);

  // --- Applications ---
  await db.query(`
    CREATE TABLE IF NOT EXISTS applications (
      id SERIAL PRIMARY KEY,
      job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      current_stage_order INTEGER NOT NULL DEFAULT 1,
      stage_status TEXT NOT NULL DEFAULT 'in_progress' CHECK (stage_status IN ('in_progress','accepted','qualified','rejected')),
      extra_fields_response JSONB DEFAULT '{}'::jsonb,
      external_click_at TIMESTAMP,
      external_confirm_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT NOW(),
      UNIQUE(job_id, student_user_id)
    )`);
  const appCols = [
    `ADD COLUMN IF NOT EXISTS extra_fields_response JSONB DEFAULT '{}'::jsonb`,
    `ADD COLUMN IF NOT EXISTS external_click_at TIMESTAMP`,
    `ADD COLUMN IF NOT EXISTS external_confirm_at TIMESTAMP`,
  ];
  for (const c of appCols) {
    await db.query(`ALTER TABLE applications ${c}`);
  }
  await db.query(`CREATE INDEX IF NOT EXISTS apps_stage_idx ON applications(job_id, current_stage_order)`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS application_stage_history (
      id SERIAL PRIMARY KEY,
      application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      stage_order INTEGER NOT NULL,
      stage_name TEXT,
      status TEXT NOT NULL,
      note TEXT,
      changed_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`);

  // --- Reminders ---
  await db.query(`
    CREATE TABLE IF NOT EXISTS stage_reminders (
      id SERIAL PRIMARY KEY,
      job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      stage_order INTEGER NOT NULL,
      kind TEXT NOT NULL,
      run_at TIMESTAMP NOT NULL,
      payload JSONB DEFAULT '{}'::jsonb,
      sent BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`);
  await db.query(`CREATE INDEX IF NOT EXISTS reminders_due_idx ON stage_reminders(run_at) WHERE sent = false`);

  // --- Gmail OAuth credentials per user ---
  await db.query(`
    CREATE TABLE IF NOT EXISTS gmail_credentials (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      access_token TEXT,
      refresh_token TEXT,
      scope TEXT,
      token_type TEXT,
      expiry_date BIGINT,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`);

  // --- Settings KV store ---
  await db.query(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`);
  await db.query(`
    INSERT INTO settings (key, value) VALUES
      ('stale_threshold_days', '10'::jsonb),
      ('weekly_report_day',    '0'::jsonb),
      ('stats_config',         '{"branch":true,"cgpa":true,"band":true,"company":true}'::jsonb)
    ON CONFLICT (key) DO NOTHING`);

  // --- Academic sessions ---
  await db.query(`
    CREATE TABLE IF NOT EXISTS academic_sessions (
      id SERIAL PRIMARY KEY,
      label TEXT NOT NULL,
      started_at TIMESTAMP NOT NULL DEFAULT NOW(),
      concluded_at TIMESTAMP,
      stats_snapshot JSONB DEFAULT '{}'::jsonb
    )`);
  await db.query(`
    INSERT INTO academic_sessions (label)
    SELECT 'Active session'
    WHERE NOT EXISTS (SELECT 1 FROM academic_sessions WHERE concluded_at IS NULL)`);

  // --- Misc kept tables ---
  await db.query(`
    CREATE TABLE IF NOT EXISTS results (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('shortlist','result')),
      content TEXT NOT NULL,
      published_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMP DEFAULT NOW()
    )`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS senior_feedback (
      id SERIAL PRIMARY KEY,
      author_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      author_name TEXT NOT NULL,
      batch TEXT,
      company TEXT,
      content TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    )`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS public_feedback (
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
    )`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS resume_template_fields (
      id SERIAL PRIMARY KEY,
      field_key TEXT UNIQUE NOT NULL,
      field_label TEXT NOT NULL,
      field_type TEXT NOT NULL DEFAULT 'text',
      section TEXT NOT NULL DEFAULT 'General',
      field_order INTEGER NOT NULL DEFAULT 0,
      required BOOLEAN NOT NULL DEFAULT false,
      active BOOLEAN NOT NULL DEFAULT true
    )`);

  await db.query(`
    INSERT INTO resume_template_fields (field_key, field_label, field_type, section, field_order, required, active) VALUES
      ('phone',          'Phone Number',      'text',     'Personal',       1, false, true),
      ('branch',         'Branch',            'text',     'Academic',       2, true,  true),
      ('cgpa',           'CGPA',              'number',   'Academic',       3, true,  true),
      ('skills',         'Skills',            'textarea', 'Technical',      4, true,  true),
      ('projects',       'Projects',          'textarea', 'Projects',       5, true,  true),
      ('certifications', 'Certifications',    'textarea', 'Certifications', 7, false, true)
    ON CONFLICT (field_key) DO NOTHING`);

  console.log("[DB] Schema ready (idempotent migrations applied)");
}

module.exports = { runMigrations };
