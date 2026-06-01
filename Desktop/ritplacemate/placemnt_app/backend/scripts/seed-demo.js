/* eslint-disable no-console */
// Demo seed for PlaceMate.
// Creates 5 students (by the emails you gave), 4 companies, 3 published jobs
// with stages + extra-fields, applications, qualified/rejected examples, and
// one student fully placed. Idempotent: re-running upserts users and re-seeds
// jobs/applications.
//
// Run with:
//   cd backend && node --use-system-ca scripts/seed-demo.js

require("dotenv").config();
const path = require("path");
const bcrypt = require("bcryptjs");
const db = require(path.join(__dirname, "..", "src", "db"));

// ---------- Accounts you can log in with ----------
const STUDENTS = [
  {
    email: "kkaustubh360@gmail.com",
    password: "Student@123",
    name: "Kaustubh K",
    usn: "1MS22CS001",
    branch: "CSE",
    cgpa: 9.10,
    batch: "2026",
    tenth: 95.0, twelfth: 92.4,
    skills: "react, node, postgres, dsa, python",
    certifications: "AWS Cloud Practitioner",
    projects: "PlaceMate Portal, AI Resume Reviewer",
  },
  {
    email: "1ms22ad030@msrit.edu",
    password: "Student@123",
    name: "Aditi D",
    usn: "1MS22AD030",
    branch: "AIML",
    cgpa: 8.75,
    batch: "2026",
    tenth: 91.0, twelfth: 89.0,
    skills: "python, tensorflow, pandas, sql",
    certifications: "TensorFlow Developer",
    projects: "Sign Language Translator, Stock Predictor",
  },
  {
    email: "fatalerror410@gmail.com",
    password: "Student@123",
    name: "Rohit N",
    usn: "1MS22EC044",
    branch: "ECE",
    cgpa: 7.60,
    batch: "2026",
    tenth: 84.0, twelfth: 82.5,
    skills: "c, embedded, verilog, python",
    certifications: "",
    projects: "IoT Weather Station, FPGA Calculator",
  },
  {
    email: "kkaustubh2004@gmail.com",
    password: "Student@123",
    name: "Kaustubh S",
    usn: "1MS22IS012",
    branch: "ISE",
    cgpa: 8.20,
    batch: "2026",
    tenth: 88.0, twelfth: 86.0,
    skills: "java, spring, sql, kafka",
    certifications: "Oracle Java SE",
    projects: "Hostel Mgmt System, Payments Microservice",
  },
  {
    email: "collegechannel695@gmail.com",
    password: "Student@123",
    name: "Sneha R",
    usn: "1MS22ME077",
    branch: "MECH",
    cgpa: 6.80,
    batch: "2026",
    tenth: 78.0, twelfth: 75.5,
    skills: "solidworks, ansys, matlab",
    certifications: "",
    projects: "Drone Frame Optimisation, CFD Heat Sink",
  },
];

const COMPANIES = [
  { email: "hr@technova.test",    name: "TechNova Recruiter",  companyName: "TechNova",   description: "Cloud + product engineering" },
  { email: "hr@innoforge.test",   name: "Innoforge HR",        companyName: "Innoforge",  description: "Fintech, low-latency systems" },
  { email: "hr@dataspan.test",    name: "DataSpan Talent",     companyName: "DataSpan",   description: "Data engineering & ML platform" },
  { email: "hr@corebridge.test",  name: "CoreBridge HR",       companyName: "CoreBridge", description: "Core ECE / hardware roles" },
];

async function upsertUser({ email, password, role, name }) {
  const hash = await bcrypt.hash(password, 10);
  const { rows } = await db.query(
    `INSERT INTO users (email, password_hash, role, name)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO UPDATE
       SET password_hash = EXCLUDED.password_hash,
           role = EXCLUDED.role,
           name = EXCLUDED.name
     RETURNING id, email, role, name`,
    [email, hash, role, name]
  );
  return rows[0];
}

async function upsertStudentProfile(userId, s) {
  await db.query(
    `INSERT INTO students
       (user_id, usn, branch, cgpa, tenth_percent, twelfth_percent,
        skills, certifications, projects, degree_level, batch,
        verification_status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'BE',$10,'approved')
     ON CONFLICT (user_id) DO UPDATE SET
       usn = EXCLUDED.usn, branch = EXCLUDED.branch, cgpa = EXCLUDED.cgpa,
       tenth_percent = EXCLUDED.tenth_percent, twelfth_percent = EXCLUDED.twelfth_percent,
       skills = EXCLUDED.skills, certifications = EXCLUDED.certifications,
       projects = EXCLUDED.projects, degree_level = EXCLUDED.degree_level,
       batch = EXCLUDED.batch, verification_status = EXCLUDED.verification_status`,
    [userId, s.usn, s.branch, s.cgpa, s.tenth, s.twelfth, s.skills, s.certifications, s.projects, s.batch]
  );
}

async function upsertCompanyProfile(userId, c) {
  await db.query(
    `INSERT INTO companies (user_id, company_name, description)
     VALUES ($1,$2,$3)
     ON CONFLICT (user_id) DO UPDATE
       SET company_name = EXCLUDED.company_name, description = EXCLUDED.description`,
    [userId, c.companyName, c.description]
  );
}

function stages(extraInterview = false) {
  // Application is auto-first; deadlines staggered for "today priority" testing.
  const today = new Date();
  const inDays = (d) => new Date(today.getTime() + d * 86400000).toISOString().slice(0, 10);
  const arr = [
    { order: 1, name: "Application",     deadline: inDays(0),  is_application: true },
    { order: 2, name: "Online Test",     deadline: inDays(3),  is_application: false },
    { order: 3, name: "Technical Round", deadline: inDays(7),  is_application: false },
  ];
  if (extraInterview) arr.push({ order: 4, name: "HR Interview", deadline: inDays(10), is_application: false });
  arr.push({ order: arr.length + 1, name: "Offer", deadline: inDays(14), is_application: false });
  return arr;
}

async function createJob({ companyUserId, title, description, ctcLpa, minCgpa, branches, batches, skills, extraFields, withHr }) {
  const stagesArr = stages(withHr);
  const { rows } = await db.query(
    `INSERT INTO jobs (company_user_id, title, description, jd_full, location, min_cgpa, ctc_lpa,
                       branch_filter, required_skills,
                       degree_level, eligible_batches, stages, extra_fields,
                       apply_mode, status, published_at, last_activity_at)
     VALUES ($1,$2,$3,$3,'Bengaluru',$4,$5,$6::jsonb,$7,'BE',$8,$9::jsonb,$10::jsonb,'in_app','published',NOW(),NOW())
     RETURNING id`,
    [
      companyUserId, title, description, minCgpa, ctcLpa,
      JSON.stringify(branches), skills, batches.join(","),
      JSON.stringify(stagesArr), JSON.stringify(extraFields || []),
    ]
  );
  return rows[0].id;
}

async function apply(jobId, studentUserId, stageOrder = 1, status = "in_progress", extra = {}) {
  await db.query(
    `INSERT INTO applications (job_id, student_user_id, current_stage_order, stage_status, extra_fields_response)
     VALUES ($1,$2,$3,$4,$5::jsonb)
     ON CONFLICT (job_id, student_user_id) DO UPDATE
       SET current_stage_order = EXCLUDED.current_stage_order,
           stage_status = EXCLUDED.stage_status,
           extra_fields_response = EXCLUDED.extra_fields_response`,
    [jobId, studentUserId, stageOrder, status, JSON.stringify(extra)]
  );
}

async function logHistory(jobId, studentUserId, stageOrder, stageName, status, note) {
  const { rows } = await db.query(
    `SELECT id FROM applications WHERE job_id=$1 AND student_user_id=$2`,
    [jobId, studentUserId]
  );
  if (!rows.length) return;
  await db.query(
    `INSERT INTO application_stage_history (application_id, stage_order, stage_name, status, note)
     VALUES ($1,$2,$3,$4,$5)`,
    [rows[0].id, stageOrder, stageName, status, note || null]
  );
}

async function seed() {
  console.log("[seed-demo] starting…");

  // --- 1. Core accounts (admin + placement_dept) so you can log in to manage things ---
  await upsertUser({ email: "admin@placemate.com",     password: "admin123",     role: "admin",          name: "Placement Admin" });
  await upsertUser({ email: "placement@placemate.com", password: "placement123", role: "placement_dept", name: "Placement Department" });

  // --- 2. Students ---
  const studentIds = {};
  for (const s of STUDENTS) {
    const u = await upsertUser({ email: s.email, password: s.password, role: "student", name: s.name });
    await upsertStudentProfile(u.id, s);
    studentIds[s.email] = u.id;
    console.log(`  student: ${s.email}  /  password: ${s.password}  (id=${u.id})`);
  }

  // --- 3. Companies ---
  const companyIds = {};
  for (const c of COMPANIES) {
    const u = await upsertUser({ email: c.email, password: "Company@123", role: "company", name: c.name });
    await upsertCompanyProfile(u.id, c);
    companyIds[c.companyName] = u.id;
    console.log(`  company: ${c.companyName} (login ${c.email} / Company@123, id=${u.id})`);
  }

  // --- 4. Clean prior demo jobs (idempotent) ---
  await db.query(
    `DELETE FROM jobs WHERE company_user_id = ANY($1::int[])`,
    [Object.values(companyIds)]
  );

  // --- 5. Jobs spanning all 3 placement bands ---
  // TechNova: SDE Intern — Above 20 LPA band, only high CGPA branches
  const techJob = await createJob({
    companyUserId: companyIds["TechNova"],
    title: "SDE Intern (Full-time conversion)",
    description: "Build product features in React + Node + Postgres.",
    ctcLpa: 24, minCgpa: 8.0,
    branches: ["CSE", "ISE", "AIML"],
    batches: ["2026"],
    skills: "react, node, postgres",
    extraFields: [
      { key: "github",     label: "GitHub profile",        type: "text",   required: true,  options: [] },
      { key: "leetcode",   label: "LeetCode handle",       type: "text",   required: false, options: [] },
      { key: "preferred",  label: "Preferred location",    type: "select", required: true,  options: ["Bengaluru","Hyderabad","Remote"] },
    ],
    withHr: true,
  });

  // Innoforge: 10-20 LPA band, all CS-ish branches
  const innoJob = await createJob({
    companyUserId: companyIds["Innoforge"],
    title: "Backend Engineer",
    description: "Java + Spring on low-latency trading systems.",
    ctcLpa: 14, minCgpa: 7.0,
    branches: ["CSE", "ISE", "AIML", "ECE"],
    batches: ["2026"],
    skills: "java, spring, sql",
    extraFields: [
      { key: "exp_years", label: "Internship months", type: "number", required: false, options: [] },
    ],
    withHr: false,
  });

  // CoreBridge: Below 10 LPA band, ECE / MECH friendly
  const coreJob = await createJob({
    companyUserId: companyIds["CoreBridge"],
    title: "Embedded Systems Trainee",
    description: "Embedded C + Verilog work on flight-control boards.",
    ctcLpa: 7, minCgpa: 6.5,
    branches: ["ECE", "MECH"],
    batches: ["2026"],
    skills: "embedded, c, verilog",
    extraFields: [],
    withHr: false,
  });

  // DataSpan: 10-20 LPA, AIML/CSE
  const dataJob = await createJob({
    companyUserId: companyIds["DataSpan"],
    title: "Data Engineer",
    description: "Python + Spark + Airflow on enterprise data lake.",
    ctcLpa: 18, minCgpa: 7.5,
    branches: ["AIML", "CSE", "ISE"],
    batches: ["2026"],
    skills: "python, sql, spark",
    extraFields: [
      { key: "kaggle", label: "Kaggle profile", type: "text", required: false, options: [] },
    ],
    withHr: true,
  });

  console.log(`  jobs: TechNova=${techJob} Innoforge=${innoJob} CoreBridge=${coreJob} DataSpan=${dataJob}`);

  // --- 6. Applications to cover every state ---
  const idK1 = studentIds["kkaustubh360@gmail.com"];
  const idAd = studentIds["1ms22ad030@msrit.edu"];
  const idRh = studentIds["fatalerror410@gmail.com"];
  const idK2 = studentIds["kkaustubh2004@gmail.com"];
  const idSn = studentIds["collegechannel695@gmail.com"];

  // TechNova: K1 advanced to HR (qualified at TR), Ad rejected at OT, K2 in OT
  await apply(techJob, idK1, 4, "in_progress", { github: "kaustubh360", leetcode: "k360", preferred: "Bengaluru" });
  await logHistory(techJob, idK1, 1, "Application",     "qualified", "Auto-applied");
  await logHistory(techJob, idK1, 2, "Online Test",     "qualified", "Score 88/100");
  await logHistory(techJob, idK1, 3, "Technical Round", "qualified", "Strong on DSA");

  await apply(techJob, idAd, 2, "rejected", { github: "aditi-d", preferred: "Hyderabad" });
  await logHistory(techJob, idAd, 1, "Application", "qualified", null);
  await logHistory(techJob, idAd, 2, "Online Test", "rejected",  "Below cutoff");

  await apply(techJob, idK2, 2, "in_progress", { github: "ks-04", preferred: "Bengaluru" });
  await logHistory(techJob, idK2, 1, "Application", "qualified", null);

  // Innoforge: K2 accepted (offer stage), Ad in TR, Rh rejected at TR
  await apply(innoJob, idK2, 5, "accepted", { exp_years: 6 });
  await logHistory(innoJob, idK2, 1, "Application",      "qualified", null);
  await logHistory(innoJob, idK2, 2, "Online Test",      "qualified", "92/100");
  await logHistory(innoJob, idK2, 3, "Technical Round",  "qualified", "Good system design");
  await logHistory(innoJob, idK2, 4, "Offer",            "accepted",  "Offer rolled out");

  await apply(innoJob, idAd, 3, "in_progress", { exp_years: 4 });
  await logHistory(innoJob, idAd, 1, "Application", "qualified", null);
  await logHistory(innoJob, idAd, 2, "Online Test", "qualified", "76/100");

  await apply(innoJob, idRh, 3, "rejected", { exp_years: 0 });
  await logHistory(innoJob, idRh, 1, "Application",     "qualified", null);
  await logHistory(innoJob, idRh, 2, "Online Test",     "qualified", "70/100");
  await logHistory(innoJob, idRh, 3, "Technical Round", "rejected",  "Weak on OS fundamentals");

  // CoreBridge: Rh advanced through, Sn applied
  await apply(coreJob, idRh, 3, "in_progress", {});
  await logHistory(coreJob, idRh, 1, "Application", "qualified", null);
  await logHistory(coreJob, idRh, 2, "Online Test", "qualified", "Solid embedded");

  await apply(coreJob, idSn, 1, "in_progress", {});

  // DataSpan: Ad qualified to HR (uses kaggle field), K1 in OT
  await apply(dataJob, idAd, 4, "in_progress", { kaggle: "aditi-d" });
  await logHistory(dataJob, idAd, 1, "Application",      "qualified", null);
  await logHistory(dataJob, idAd, 2, "Online Test",      "qualified", "84/100");
  await logHistory(dataJob, idAd, 3, "Technical Round",  "qualified", "Great SQL");

  await apply(dataJob, idK1, 2, "in_progress", { kaggle: "k360" });
  await logHistory(dataJob, idK1, 1, "Application", "qualified", null);

  // --- 7. Mark K2 as placed (Innoforge / 14 LPA / "10 to 20 LPA" band) ---
  await db.query(
    `UPDATE students
        SET placement_status = 'placed',
            placed_band = '10 to 20 LPA',
            placed_company_id = $1
      WHERE user_id = $2`,
    [companyIds["Innoforge"], idK2]
  );

  console.log("[seed-demo] done.\n");
  console.log("Login credentials:");
  console.log("  admin           admin@placemate.com         admin123");
  console.log("  placement_dept  placement@placemate.com     placement123");
  for (const s of STUDENTS) {
    console.log(`  student         ${s.email.padEnd(28)} ${s.password}`);
  }
  for (const c of COMPANIES) {
    console.log(`  company         ${c.email.padEnd(28)} Company@123   (${c.companyName})`);
  }
  process.exit(0);
}

seed().catch((err) => {
  console.error("[seed-demo] failed:", err);
  process.exit(1);
});
