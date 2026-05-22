CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('student', 'admin', 'placement_dept', 'company')),
  name TEXT NOT NULL
);

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users
  ADD CONSTRAINT users_role_check CHECK (role IN ('student', 'admin', 'placement_dept', 'company'));

CREATE TABLE IF NOT EXISTS students (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  branch TEXT,
  cgpa NUMERIC(3,2),
  skills TEXT,
  projects TEXT
);

CREATE TABLE IF NOT EXISTS companies (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  company_name TEXT NOT NULL,
  description TEXT
);

CREATE TABLE IF NOT EXISTS jobs (
  id SERIAL PRIMARY KEY,
  company_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  location TEXT,
  -- min_cgpa retained for compatibility only; no longer used in gating logic.
  min_cgpa NUMERIC(3,2) DEFAULT 0,
  ctc_lpa NUMERIC(6,2) DEFAULT 0,
  eligible_branches TEXT,
  required_skills TEXT,
  -- Placement-approval workflow. Companies submit jobs as 'pending'; placement
  -- dept transitions them to 'approved' (visible to students) or 'rejected'.
  status TEXT NOT NULL DEFAULT 'approved',
  approval_notes TEXT NOT NULL DEFAULT '',
  approved_at TIMESTAMP,
  approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS applications (
  id SERIAL PRIMARY KEY,
  job_id INTEGER REFERENCES jobs(id) ON DELETE CASCADE,
  student_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  status TEXT DEFAULT 'applied',
  match_percentage INTEGER DEFAULT 0,
  skill_gap TEXT,
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(job_id, student_user_id)
);

CREATE TABLE IF NOT EXISTS results (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('shortlist', 'result')),
  content TEXT NOT NULL,
  published_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

-- Placement bands classify jobs by CTC (LPA) and cap how many offers a student
-- can accept within each band. A band covers [min_ctc, max_ctc); max_ctc NULL
-- means the top band (no upper bound). min_cgpa is kept nullable for legacy
-- data but is no longer used in gating logic.
CREATE TABLE IF NOT EXISTS placement_bands (
  id SERIAL PRIMARY KEY,
  band_name TEXT UNIQUE NOT NULL,
  min_cgpa NUMERIC(3,2) DEFAULT 0,
  min_ctc NUMERIC(6,2) NOT NULL DEFAULT 0,
  max_ctc NUMERIC(6,2),
  offers_allowed INTEGER NOT NULL DEFAULT 1
);

INSERT INTO placement_bands (band_name, min_ctc, max_ctc, offers_allowed) VALUES
  ('Below 10 LPA',  0,  10,   1),
  ('10 to 20 LPA',  10, 20,   1),
  ('Above 20 LPA',  20, NULL, 1)
ON CONFLICT (band_name) DO NOTHING;

CREATE TABLE IF NOT EXISTS drives (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  drive_date DATE NOT NULL,
  details TEXT
);

CREATE TABLE IF NOT EXISTS placement_stats (
  id SERIAL PRIMARY KEY,
  year INTEGER NOT NULL,
  placed INTEGER NOT NULL,
  total_students INTEGER NOT NULL,
  top_companies TEXT
);

CREATE TABLE IF NOT EXISTS feedback (
  id SERIAL PRIMARY KEY,
  student_name TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assessments (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  questions_json JSONB NOT NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assessment_attempts (
  id SERIAL PRIMARY KEY,
  assessment_id INTEGER REFERENCES assessments(id) ON DELETE CASCADE,
  student_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  answers_json JSONB NOT NULL,
  score INTEGER NOT NULL,
  total INTEGER NOT NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS job_assessments (
  id SERIAL PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  questions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  answers_json JSONB DEFAULT '{}'::jsonb,
  score INTEGER,
  source TEXT DEFAULT 'claude',
  submitted_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE(job_id, student_user_id)
);

CREATE TABLE IF NOT EXISTS job_assessment_templates (
  id SERIAL PRIMARY KEY,
  job_id INTEGER UNIQUE NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  questions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  enabled BOOLEAN NOT NULL DEFAULT false,
  source TEXT DEFAULT 'claude',
  generated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  enabled_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS interview_session_analyses (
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
);

-- Resume template fields (defined by admin/placement dept)
CREATE TABLE IF NOT EXISTS resume_template_fields (
  id SERIAL PRIMARY KEY,
  field_key TEXT UNIQUE NOT NULL,
  field_label TEXT NOT NULL,
  field_type TEXT NOT NULL DEFAULT 'text',
  section TEXT NOT NULL DEFAULT 'General',
  field_order INTEGER NOT NULL DEFAULT 0,
  required BOOLEAN NOT NULL DEFAULT false,
  active BOOLEAN NOT NULL DEFAULT true
);

ALTER TABLE students ADD COLUMN IF NOT EXISTS profile_json JSONB DEFAULT '{}';

-- New columns for job: internship stipend, degree level (UG/PG), eligible batches, JD attachment.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS internship_stipend NUMERIC(10,2);
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS degree_level TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS eligible_batches TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS jd_doc TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS jd_doc_name TEXT;

-- New columns for student: UG/PG, batch year, passport photo (base64 data URL).
ALTER TABLE students ADD COLUMN IF NOT EXISTS degree_level TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS batch TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS passport_photo TEXT;

-- Senior feedback shared with juniors.
CREATE TABLE IF NOT EXISTS senior_feedback (
  id SERIAL PRIMARY KEY,
  author_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL,
  batch TEXT,
  company TEXT,
  content TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

INSERT INTO resume_template_fields (field_key, field_label, field_type, section, field_order, required, active) VALUES
  ('phone',          'Phone Number',      'text',     'Personal',       1, false, true),
  ('branch',         'Branch',            'text',     'Academic',       2, true,  true),
  ('cgpa',           'CGPA',              'number',   'Academic',       3, true,  true),
  ('skills',         'Skills',            'textarea', 'Technical',      4, true,  true),
  ('projects',       'Projects',          'textarea', 'Projects',       5, true,  true),
  ('education',      'Education History', 'textarea', 'Education',      6, false, true),
  ('certifications', 'Certifications',    'textarea', 'Certifications', 7, false, true)
ON CONFLICT (field_key) DO NOTHING;
