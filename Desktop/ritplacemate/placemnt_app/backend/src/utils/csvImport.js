// CSV import for bulk student upload from Google Sheets export.
// Expected headers (case-insensitive): usn, name, email, branch, batch, cgpa,
// tenth_percent (or "10th"), twelfth_percent (or "12th"), skills, certifications,
// resume_link (or "resume").

function parseCSV(text) {
  const rows = [];
  let cur = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else {
      if (c === '"') inQuotes = true;
      else if (c === ",") { cur.push(field); field = ""; }
      else if (c === "\n") { cur.push(field); rows.push(cur); cur = []; field = ""; }
      else if (c === "\r") { /* skip */ }
      else field += c;
    }
  }
  if (field.length || cur.length) { cur.push(field); rows.push(cur); }
  return rows.filter((r) => r.some((v) => String(v).trim() !== ""));
}

const HEADER_ALIASES = {
  usn: ["usn", "roll", "rollno", "roll_no", "rollnumber"],
  name: ["name", "full_name", "student_name"],
  email: ["email", "mail", "emailid"],
  branch: ["branch", "department", "dept"],
  batch: ["batch", "year", "graduation_year", "passout"],
  cgpa: ["cgpa", "gpa"],
  tenth_percent: ["tenth_percent", "10th", "10th_percent", "tenth", "sslc"],
  twelfth_percent: ["twelfth_percent", "12th", "12th_percent", "twelfth", "puc", "hsc"],
  skills: ["skills", "technical_skills"],
  certifications: ["certifications", "certs"],
  resume_link: ["resume_link", "resume", "resume_url", "cv", "cv_link"],
};

function normaliseHeader(h) {
  const k = String(h || "").trim().toLowerCase().replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, "");
  for (const [canonical, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.includes(k)) return canonical;
  }
  return null;
}

function parseStudentsCSV(text) {
  const rows = parseCSV(text);
  if (!rows.length) return { rows: [], errors: ["Empty CSV"] };
  const header = rows[0].map(normaliseHeader);
  const errors = [];
  if (!header.includes("email")) errors.push("Missing required column: email");
  if (!header.includes("name")) errors.push("Missing required column: name");
  if (errors.length) return { rows: [], errors };

  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const obj = {};
    header.forEach((k, idx) => {
      if (!k) return;
      const v = row[idx];
      if (v === undefined || v === null) return;
      obj[k] = String(v).trim();
    });
    if (!obj.email || !obj.name) continue;
    if (obj.cgpa) obj.cgpa = parseFloat(obj.cgpa) || null;
    if (obj.tenth_percent) obj.tenth_percent = parseFloat(obj.tenth_percent) || null;
    if (obj.twelfth_percent) obj.twelfth_percent = parseFloat(obj.twelfth_percent) || null;
    out.push(obj);
  }
  return { rows: out, errors: [] };
}

module.exports = { parseCSV, parseStudentsCSV };
