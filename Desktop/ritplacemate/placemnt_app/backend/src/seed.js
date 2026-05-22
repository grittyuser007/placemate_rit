require("dotenv").config();
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const db = require("./db");

async function upsertUser({ email, password, role, name }) {
  const hash = await bcrypt.hash(password, 10);
  const { rows } = await db.query(
    `INSERT INTO users (email, password_hash, role, name)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (email)
     DO UPDATE SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role, name = EXCLUDED.name
     RETURNING *`,
    [email, hash, role, name]
  );
  return rows[0];
}

async function seed() {
  const sql = fs.readFileSync(path.join(__dirname, "seed.sql"), "utf8");
  await db.query(sql);

  const admin = await upsertUser({
    email: "admin@placemate.com",
    password: "admin123",
    role: "admin",
    name: "Placement Admin",
  });

  await upsertUser({
    email: "placement@placemate.com",
    password: "placement123",
    role: "placement_dept",
    name: "Placement Department",
  });

  const student = await upsertUser({
    email: "student@placemate.com",
    password: "student123",
    role: "student",
    name: "Arjun Student",
  });

  const companyUser = await upsertUser({
    email: "company@placemate.com",
    password: "company123",
    role: "company",
    name: "TechNova Recruiter",
  });

  await db.query(
    `INSERT INTO students (user_id, branch, cgpa, skills, projects)
     VALUES ($1, 'CSE', 8.40, 'javascript, react, node, sql, dsa', 'Placement Portal MVP, Chatbot Demo')
     ON CONFLICT (user_id)
     DO UPDATE SET branch = EXCLUDED.branch, cgpa = EXCLUDED.cgpa, skills = EXCLUDED.skills, projects = EXCLUDED.projects`,
    [student.id]
  );

  await db.query(
    `INSERT INTO companies (user_id, company_name, description)
     VALUES ($1, 'TechNova', 'Product engineering and cloud services')
     ON CONFLICT (user_id)
     DO UPDATE SET company_name = EXCLUDED.company_name, description = EXCLUDED.description`,
    [companyUser.id]
  );

  await db.query(
    `INSERT INTO jobs (company_user_id, title, description, location, min_cgpa, eligible_branches, required_skills)
     VALUES ($1, 'SDE Intern', 'Work on react node sql and cloud microservices', 'Bengaluru', 7.00, 'CSE,IT', 'react,node,sql')
     ON CONFLICT DO NOTHING`,
    [companyUser.id]
  );

  await db.query(
    `INSERT INTO placement_bands (band_name, min_cgpa)
     VALUES ('Band A', 8.00), ('Band B', 7.00)
     ON CONFLICT (band_name) DO NOTHING`
  );

  await db.query(
    `INSERT INTO drives (title, drive_date, details)
     VALUES ('TechNova Campus Drive', CURRENT_DATE + INTERVAL '7 day', 'Online OA + technical interview')
     ON CONFLICT DO NOTHING`
  );

  await db.query(
    `INSERT INTO placement_stats (year, placed, total_students, top_companies)
     VALUES (2025, 140, 180, 'TechNova, Innoforge, DataSpan')
     ON CONFLICT DO NOTHING`
  );

  await db.query(
    `INSERT INTO feedback (student_name, content)
     VALUES ('Priya', 'Focus on core CS and one strong project helped me crack interviews.')
     ON CONFLICT DO NOTHING`
  );

  await db.query(
    `INSERT INTO assessments (title, created_by, questions_json)
     VALUES (
      'Aptitude + Basics Test',
      $1,
      $2::jsonb
     )
     ON CONFLICT DO NOTHING`,
    [
      admin.id,
      JSON.stringify([
        {
          id: 1,
          type: "mcq",
          question: "What is the time complexity of binary search?",
          options: ["O(n)", "O(log n)", "O(n log n)", "O(1)"],
          answer: "O(log n)",
        },
        {
          id: 2,
          type: "coding",
          question: "Write pseudo steps to reverse a string.",
          answer: "reverse",
        },
      ]),
    ]
  );

  console.log("Seed completed successfully.");
  process.exit(0);
}

seed().catch((err) => {
  console.error("Seed failed:", err.message);
  process.exit(1);
});
