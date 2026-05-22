import { useEffect, useMemo, useState } from "react";
import { City, State } from "country-state-city";
import { apiFetch, API_URL } from "../api";
import ResumeView from "../components/ResumeView";
import Sidebar from "../components/Sidebar";

const INDIA_COUNTRY_CODE = "IN";

const BRANCH_DROPDOWN_OPTIONS = [
  { label: "CSE", value: "CSE" },
  { label: "AIML", value: "AIML" },
  { label: "CS-AIML", value: "CS-AIML" },
  { label: "Cyber Security", value: "Cyber Security" },
  { label: "ML", value: "ML" },
  { label: "ISE / IT", value: "ISE/IT" },
  { label: "IT", value: "IT" },
  { label: "ECE", value: "ECE" },
  { label: "EEE", value: "EEE" },
  { label: "Data Science", value: "Data Science" },
  { label: "Mechanical", value: "Mechanical" },
  { label: "Civil", value: "Civil" },
  { label: "MBA", value: "MBA" },
  { label: "MCA", value: "MCA" },
];

export default function PlacementPage({ token, user, onLogout }) {
  const adminMenus = useMemo(() => {
    const menus = ["Dashboard", "Student Management", "Company Management"];
    if (user.role === "admin") {
      menus.push("User Management", "Placement Dept Management");
    }
    menus.push("Job Management", "Resume Template", "Assessments", "Band Rules", "Drives", "Statistics", "AI Insights", "Student Feedback");
    return menus;
  }, [user.role]);
  const [activeMenu, setActiveMenu] = useState("Dashboard");
  const [students, setStudents] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [placementDeptUsers, setPlacementDeptUsers] = useState([]);
  const [allUsers, setAllUsers] = useState([]);
  const [bands, setBands] = useState([]);
  const [placementJobs, setPlacementJobs] = useState([]);
  const [jobApplications, setJobApplications] = useState([]);
  const [selectedJobId, setSelectedJobId] = useState(0);
  const [dashboardStats, setDashboardStats] = useState({
    totals: { students: 0, companies: 0, jobs: 0, applications: 0, unique_applicants: 0 },
    jobsTrend: [],
    applicationsTrend: [],
  });
  const [modelMetrics, setModelMetrics] = useState(null);
  const [modelMetricsLoading, setModelMetricsLoading] = useState(false);
  const [toast, setToast] = useState("");

  const [bandForm, setBandForm] = useState({ bandName: "", minCtc: "", maxCtc: "", offersAllowed: "1" });
  const [driveForm, setDriveForm] = useState({ title: "", driveDate: "", details: "" });
  const [statsForm, setStatsForm] = useState({ year: "", placed: "", totalStudents: "", topCompanies: "" });
  const [placementDeptForm, setPlacementDeptForm] = useState({ name: "", email: "", password: "" });
  const [studentForm, setStudentForm] = useState({
    name: "", email: "", password: "", branch: "", degree_level: "", cgpa: "",
  });
  const [showStudentModal, setShowStudentModal] = useState(false);
  const [showCompanyModal, setShowCompanyModal] = useState(false);
  const [showPlacementDeptModal, setShowPlacementDeptModal] = useState(false);
  const [showUserModal, setShowUserModal] = useState(false);
  const [showJobModal, setShowJobModal] = useState(false);
  const [showEditJobModal, setShowEditJobModal] = useState(false);
  const [showEditUserModal, setShowEditUserModal] = useState(false);
  const [companyForm, setCompanyForm] = useState({ name: "", email: "", password: "", companyName: "", description: "" });
  const [userForm, setUserForm] = useState({
    name: "",
    email: "",
    password: "",
    role: "student",
    companyName: "",
    companyDescription: "",
  });
  const [editUserForm, setEditUserForm] = useState({
    id: null,
    name: "",
    email: "",
    password: "",
    role: "",
    companyName: "",
    companyDescription: "",
  });
  const [adminTemplateFields, setAdminTemplateFields] = useState([]);
  const [selectedJobBranches, setSelectedJobBranches] = useState([]);
  const [selectedJobStateIso, setSelectedJobStateIso] = useState("");
  const [selectedJobDistrictCity, setSelectedJobDistrictCity] = useState("");
  const [selectedEditJobBranches, setSelectedEditJobBranches] = useState([]);
  const [selectedEditJobStateIso, setSelectedEditJobStateIso] = useState("");
  const [selectedEditJobDistrictCity, setSelectedEditJobDistrictCity] = useState("");
  const [jobForm, setJobForm] = useState({
    companyUserId: "",
    title: "",
    description: "",
    location: "",
    minCgpa: "",
    ctcLpa: "",
    internshipStipend: "",
    degreeLevel: "",
    eligibleBatches: "",
    eligibleBranches: "",
    requiredSkills: "",
  });
  const [editJobForm, setEditJobForm] = useState({
    id: null,
    companyUserId: "",
    title: "",
    description: "",
    location: "",
    minCgpa: "",
    ctcLpa: "",
    internshipStipend: "",
    degreeLevel: "",
    eligibleBatches: "",
    eligibleBranches: "",
    requiredSkills: "",
  });
  const [templateFieldForm, setTemplateFieldForm] = useState({ fieldLabel: "", fieldType: "text", section: "General", required: false });
  const [showTemplateFieldModal, setShowTemplateFieldModal] = useState(false);
  const [studentResume, setStudentResume] = useState(null);
  const [studentProfile, setStudentProfile] = useState(null);
  const [bulkResult, setBulkResult] = useState(null);
  const [publicFeedback, setPublicFeedback] = useState([]);
  const [publicFeedbackLoaded, setPublicFeedbackLoaded] = useState(false);

  async function loadPublicFeedback() {
    try {
      const rows = await apiFetch("/placement/public-feedback", { token });
      setPublicFeedback(rows || []);
      setPublicFeedbackLoaded(true);
    } catch (e) {
      setToast(e.message);
    }
  }
  const [assessmentTitle, setAssessmentTitle] = useState("");
  const [assessmentQuestions, setAssessmentQuestions] = useState([]);
  const [qForm, setQForm] = useState({ type: "mcq", question: "", opt1: "", opt2: "", opt3: "", opt4: "", answer: "" });
  const [jaJobs, setJaJobs] = useState([]);
  const [jaGenerating, setJaGenerating] = useState(null); // jobId currently generating
  const [verifications, setVerifications] = useState([]);
  const [verifyNotes, setVerifyNotes] = useState({});

  async function loadJaJobs() {
    try {
      const rows = await apiFetch("/placement/assessment-jobs", { token });
      setJaJobs(rows || []);
    } catch (e) {
      setToast(e.message);
    }
  }

  async function generateJaTemplate(jobId) {
    setJaGenerating(jobId);
    try {
      await apiFetch(`/placement/jobs/${jobId}/assessment/generate`, { token, method: "POST" });
      setToast("Assessment generated and enabled.");
      await loadJaJobs();
    } catch (e) {
      setToast(e.message);
    } finally {
      setJaGenerating(null);
    }
  }

  async function toggleJaTemplate(jobId, currentEnabled) {
    try {
      await apiFetch(`/placement/jobs/${jobId}/assessment/toggle`, { token, method: "PUT", body: { enabled: !currentEnabled } });
      await loadJaJobs();
    } catch (e) {
      setToast(e.message);
    }
  }

  async function loadVerifications() {
    try {
      const rows = await apiFetch("/placement/verifications", { token });
      setVerifications(rows || []);
    } catch (e) {
      setToast(e.message);
    }
  }

  async function handleVerification(studentId, action) {
    try {
      const notes = verifyNotes[studentId] || "";
      await apiFetch(`/placement/verifications/${studentId}`, { token, method: "PUT", body: { action, notes } });
      setToast(`Profile ${action === "approve" ? "approved" : "rejected"}.`);
      await load();
    } catch (e) {
      setToast(e.message);
    }
  }

  async function load() {
    const [s, c, b, tmpl, d, jobs] = await Promise.all([
      apiFetch("/admin/students", { token }),
      apiFetch("/admin/companies", { token }),
      apiFetch("/admin/bands", { token }),
      apiFetch("/admin/resume-template", { token }),
      apiFetch("/admin/dashboard", { token }),
      apiFetch("/placement/jobs", { token }),
    ]);
    setStudents(s);
    setCompanies(c);
    setBands(b);
    setPlacementJobs(jobs || []);
    setAdminTemplateFields(tmpl || []);
    setDashboardStats(
      d || {
        totals: { students: 0, companies: 0, jobs: 0, applications: 0, unique_applicants: 0 },
        jobsTrend: [],
        applicationsTrend: [],
      }
    );
    if (user.role === "admin") {
      const [p, users] = await Promise.all([
        apiFetch("/admin/placement-dept", { token }),
        apiFetch("/admin/users", { token }),
      ]);
      setPlacementDeptUsers(p || []);
      setAllUsers(users || []);
    }

    setJobForm((prev) => ({
      ...prev,
      companyUserId: prev.companyUserId || (c[0]?.id ? String(c[0].id) : ""),
    }));
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!adminMenus.includes(activeMenu)) {
      setActiveMenu("Dashboard");
    }
  }, [activeMenu, adminMenus]);

  useEffect(() => {
    if (activeMenu === "Assessments") loadJaJobs();
  }, [activeMenu]);

  useEffect(() => {
    if (activeMenu !== "AI Insights") return;
    let cancelled = false;
    (async () => {
      setModelMetricsLoading(true);
      try {
        const data = await apiFetch("/placement/model-performance", { token });
        if (!cancelled) setModelMetrics(data);
      } catch (err) {
        if (!cancelled) setToast(err.message);
      } finally {
        if (!cancelled) setModelMetricsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [activeMenu, token]);

  useEffect(() => {
    if (activeMenu === "Student Feedback" && !publicFeedbackLoaded) {
      loadPublicFeedback();
    }
  }, [activeMenu, publicFeedbackLoaded]);

  const avgCgpa = useMemo(() => {
    if (!students.length) return "0.00";
    return (students.reduce((acc, s) => acc + Number(s.cgpa || 0), 0) / students.length).toFixed(2);
  }, [students]);

  const jobsTrendMax = useMemo(() => {
    const vals = (dashboardStats.jobsTrend || []).map((r) => Number(r.count || 0));
    return Math.max(1, ...vals);
  }, [dashboardStats]);

  const applicationsTrendMax = useMemo(() => {
    const vals = (dashboardStats.applicationsTrend || []).map((r) => Number(r.count || 0));
    return Math.max(1, ...vals);
  }, [dashboardStats]);

  const indiaStates = useMemo(() => State.getStatesOfCountry(INDIA_COUNTRY_CODE) || [], []);
  const indiaDistrictCityOptions = useMemo(() => {
    if (!selectedJobStateIso) return [];
    return City.getCitiesOfState(INDIA_COUNTRY_CODE, selectedJobStateIso) || [];
  }, [selectedJobStateIso]);

  const indiaDistrictCityOptionsForEdit = useMemo(() => {
    if (!selectedEditJobStateIso) return [];
    return City.getCitiesOfState(INDIA_COUNTRY_CODE, selectedEditJobStateIso) || [];
  }, [selectedEditJobStateIso]);

  async function removeStudent(id) {
    await apiFetch(`/admin/students/${id}`, { token, method: "DELETE" });
    setToast("Student removed");
    load();
  }

  async function createStudentLogin(e) {
    e.preventDefault();
    // Reuse the bulk endpoint with a single row so all profile fields
    // (branch / degree_level / cgpa) get persisted in one round-trip.
    try {
      const res = await apiFetch("/admin/students/bulk", {
        token,
        method: "POST",
        body: { rows: [studentForm] },
      });
      if (res.failed) {
        const err = (res.errors && res.errors[0] && res.errors[0].message) || "Could not create student";
        setToast(err);
        return;
      }
      setStudentForm({ name: "", email: "", password: "", branch: "", degree_level: "", cgpa: "" });
      setShowStudentModal(false);
      setToast("Student created");
      load();
    } catch (err) {
      setToast(err.message || "Could not create student");
    }
  }

  // Lazy-loads SheetJS from a CDN the first time the user picks a file. Kept
  // off package.json so we don't bloat the bundle for users who never bulk-add.
  async function ensureXlsxLoaded() {
    if (window.XLSX) return window.XLSX;
    await new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
      s.onload = resolve;
      s.onerror = () => reject(new Error("Failed to load Excel parser. Check your internet connection."));
      document.body.appendChild(s);
    });
    return window.XLSX;
  }

  async function handleBulkStudentUpload(file) {
    if (!file) return;
    try {
      const XLSX = await ensureXlsxLoaded();
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const raw = XLSX.utils.sheet_to_json(sheet, { defval: "" });
      // Normalize header keys to snake_case lower so headers like "Degree Level"
      // or "DegreeLevel" map to degree_level.
      const rows = raw.map((r) => {
        const out = {};
        for (const k of Object.keys(r)) {
          const norm = String(k).trim().toLowerCase().replace(/[\s\-]+/g, "_");
          out[norm] = r[k];
        }
        return out;
      });
      if (!rows.length) {
        setToast("No rows found in the file.");
        return;
      }
      if (!window.confirm(`Import ${rows.length} student row(s)?`)) return;
      const res = await apiFetch("/admin/students/bulk", { token, method: "POST", body: { rows } });
      setBulkResult(res);
      load();
    } catch (err) {
      setBulkResult({ created: 0, failed: 0, total: 0, errors: [{ row: "-", email: "-", message: err.message || "Bulk upload failed" }] });
    }
  }

  function downloadBulkStudentTemplate() {
    const headers = "name,email,password,branch,degree_level,cgpa";
    const sample = "Jane Doe,jane@example.com,Pass@123,CSE,UG,8.5";
    const blob = new Blob([`${headers}\n${sample}\n`], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = "students_template.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function removeCompany(id) {
    await apiFetch(`/admin/companies/${id}`, { token, method: "DELETE" });
    setToast("Company removed");
    load();
  }

  async function createCompany(e) {
    e.preventDefault();
    try {
      await apiFetch("/admin/companies", { token, method: "POST", body: companyForm });
      setCompanyForm({ name: "", email: "", password: "", companyName: "", description: "" });
      setShowCompanyModal(false);
      setToast("Company account created");
      load();
    } catch (e2) {
      setToast(e2.message || "Unable to create company account");
    }
  }

  async function createPlacementDept(e) {
    e.preventDefault();
    await apiFetch("/admin/placement-dept", {
      token,
      method: "POST",
      body: placementDeptForm,
    });
    setToast("Placement department account created");
    setPlacementDeptForm({ name: "", email: "", password: "" });
    load();
  }

  async function removePlacementDept(id) {
    await apiFetch(`/admin/placement-dept/${id}`, { token, method: "DELETE" });
    setToast("Placement department account removed");
    load();
  }

  async function createUser(e) {
    e.preventDefault();
    try {
      await apiFetch("/admin/users", { token, method: "POST", body: userForm });
      setToast("User account created");
      setUserForm({
        name: "",
        email: "",
        password: "",
        role: "student",
        companyName: "",
        companyDescription: "",
      });
      setShowUserModal(false);
      load();
    } catch (e2) {
      setToast(e2.message || "Unable to create user");
    }
  }

  function openEditUserModal(u) {
    setEditUserForm({
      id: u.id,
      name: u.name || "",
      email: u.email || "",
      password: "",
      role: u.role,
      companyName: u.company_name || "",
      companyDescription: "",
    });
    setShowEditUserModal(true);
  }

  async function updateUser(e) {
    e.preventDefault();
    if (!editUserForm.id) return;

    const payload = {
      name: editUserForm.name,
      email: editUserForm.email,
      ...(editUserForm.password ? { password: editUserForm.password } : {}),
      ...(editUserForm.role === "company"
        ? {
            companyName: editUserForm.companyName,
            companyDescription: editUserForm.companyDescription,
          }
        : {}),
    };

    try {
      await apiFetch(`/admin/users/${editUserForm.id}`, { token, method: "PUT", body: payload });
      setToast("User updated");
      setShowEditUserModal(false);
      load();
    } catch (e2) {
      setToast(e2.message || "Unable to update user");
    }
  }

  async function removeUser(id) {
    if (!window.confirm("Remove this user account?")) return;
    try {
      await apiFetch(`/admin/users/${id}`, { token, method: "DELETE" });
      setToast("User removed");
      load();
    } catch (e2) {
      setToast(e2.message || "Unable to remove user");
    }
  }

  async function addTemplateField(e) {
    e.preventDefault();
    try {
      await apiFetch("/admin/resume-template", { token, method: "POST", body: templateFieldForm });
      setTemplateFieldForm({ fieldLabel: "", fieldType: "text", section: "General", required: false });
      setShowTemplateFieldModal(false);
      setToast("Field added to resume template");
      load();
    } catch (e2) {
      setToast(e2.message || "Unable to add field");
    }
  }

  async function deleteTemplateField(id) {
    if (!window.confirm("Delete this field from the resume template?")) return;
    await apiFetch(`/admin/resume-template/${id}`, { token, method: "DELETE" });
    setToast("Field removed");
    load();
  }

  async function toggleTemplateField(id, active) {
    await apiFetch(`/admin/resume-template/${id}`, { token, method: "PUT", body: { active: !active } });
    load();
  }

  async function viewStudentProfile(id) {
    try {
      const data = await apiFetch(`/admin/students/${id}/resume`, { token });
      setStudentProfile({ ...data, studentId: id });
    } catch (e) {
      setToast(e.message);
    }
  }

  async function viewStudentResume(id) {
    try {
      const data = await apiFetch(`/admin/students/${id}/resume`, { token });
      setStudentResume(data);
    } catch (e) {
      setToast(e.message);
    }
  }

  async function createPlacementJob(e) {
    e.preventDefault();
    const selectedState = indiaStates.find((s) => s.isoCode === selectedJobStateIso);
    const locationValue = selectedJobDistrictCity
      ? `${selectedJobDistrictCity}, ${selectedState?.name || ""}`
      : selectedState?.name || "";

    try {
      await apiFetch("/placement/jobs", {
        token,
        method: "POST",
        body: {
          ...jobForm,
          location: locationValue,
          eligibleBranches: selectedJobBranches.join(","),
          companyUserId: Number(jobForm.companyUserId),
          minCgpa: jobForm.minCgpa === "" ? 0 : Number(jobForm.minCgpa),
          ctcLpa: jobForm.ctcLpa === "" ? 0 : Number(jobForm.ctcLpa),
          internshipStipend: jobForm.internshipStipend === "" ? null : Number(jobForm.internshipStipend),
          degreeLevel: jobForm.degreeLevel || "",
          eligibleBatches: jobForm.eligibleBatches || "",
        },
      });
      setToast("Job posted by placement department");
      setJobForm((prev) => ({
        companyUserId: prev.companyUserId,
        title: "",
        description: "",
        location: "",
        minCgpa: "",
        ctcLpa: "",
        internshipStipend: "",
        degreeLevel: "",
        eligibleBatches: "",
        eligibleBranches: "",
        requiredSkills: "",
      }));
      setSelectedJobBranches([]);
      setSelectedJobStateIso("");
      setSelectedJobDistrictCity("");
      setShowJobModal(false);
      load();
    } catch (e2) {
      setToast(e2.message || "Unable to create job");
    }
  }

  // Triggers a browser download of every student's plain-text resume,
  // assembled server-side. Sends the auth token via fetch (not a plain link
  // navigation) so the request reaches the protected endpoint.
  async function downloadAllResumes() {
    try {
      const res = await fetch(`${API_URL}/placement/resumes/bulk`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      const blob = await res.blob();
      const a = document.createElement("a");
      const url = URL.createObjectURL(blob);
      a.href = url;
      a.download = `all_resumes_${Date.now()}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setToast(e.message || "Unable to download resumes");
    }
  }

  // Sends a campus-drive email to every eligible student via the backend's
  // Gmail SMTP transport (configured in backend/.env). Previews the recipient
  // count first; lets the user override subject/body.
  async function mailEligibleStudents(jobId) {
    try {
      const data = await apiFetch(`/placement/jobs/${jobId}/eligible-students`, { token });
      const count = (data.students || []).length;
      if (!count) {
        setToast("No eligible students for this job.");
        return;
      }
      if (!window.confirm(`Send campus-drive email to ${count} eligible student(s) for "${data.job?.title || ""}"?`)) {
        return;
      }
      const subject = window.prompt("Email subject:", `Campus Drive: ${data.job?.title || "Opportunity"}`);
      if (subject == null) return;
      const body = window.prompt(
        "Email body:",
        `Hello,\n\nYou are eligible for the upcoming campus drive: ${data.job?.title || ""}.\n\nRegards,\nPlacement Cell`
      );
      if (body == null) return;
      const res = await apiFetch(`/placement/jobs/${jobId}/mail-eligible`, {
        token,
        method: "POST",
        body: { subject, body },
      });
      setToast(res.message || `Sent to ${count} student(s).`);
    } catch (e) {
      setToast(e.message || "Unable to send mail");
    }
  }

  async function loadJobApplications(jobId) {
    try {
      const data = await apiFetch(`/placement/jobs/${jobId}/applications`, { token });
      setSelectedJobId(jobId);
      setJobApplications(data || []);
    } catch (e2) {
      setToast(e2.message || "Unable to load applications");
    }
  }

  function toggleJobBranch(branchValue) {
    setSelectedJobBranches((prev) =>
      prev.includes(branchValue)
        ? prev.filter((b) => b !== branchValue)
        : [...prev, branchValue]
    );
  }

  function toggleEditJobBranch(branchValue) {
    setSelectedEditJobBranches((prev) =>
      prev.includes(branchValue)
        ? prev.filter((b) => b !== branchValue)
        : [...prev, branchValue]
    );
  }

  function openEditJobModal(job) {
    const parts = String(job.location || "").split(",").map((p) => p.trim()).filter(Boolean);
    const stateName = parts.length > 1 ? parts[parts.length - 1] : parts[0] || "";
    const cityName = parts.length > 1 ? parts.slice(0, -1).join(", ") : "";
    const matchedState = indiaStates.find((s) => s.name.toLowerCase() === stateName.toLowerCase());
    const parsedBranches = String(job.eligible_branches || "")
      .split(",")
      .map((b) => b.trim())
      .filter(Boolean);

    setEditJobForm({
      id: job.id,
      companyUserId: String(job.company_user_id || ""),
      title: job.title || "",
      description: job.description || "",
      location: job.location || "",
      minCgpa: job.min_cgpa ?? "",
      ctcLpa: job.ctc_lpa ?? "",
      internshipStipend: job.internship_stipend ?? "",
      degreeLevel: job.degree_level || "",
      eligibleBatches: job.eligible_batches || "",
      eligibleBranches: job.eligible_branches || "",
      requiredSkills: job.required_skills || "",
    });
    setSelectedEditJobBranches(parsedBranches);
    setSelectedEditJobStateIso(matchedState?.isoCode || "");
    setSelectedEditJobDistrictCity(cityName);
    setShowEditJobModal(true);
  }

  async function updatePlacementJob(e) {
    e.preventDefault();
    if (!editJobForm.id) return;
    const selectedState = indiaStates.find((s) => s.isoCode === selectedEditJobStateIso);
    const locationValue = selectedEditJobDistrictCity
      ? `${selectedEditJobDistrictCity}, ${selectedState?.name || ""}`
      : selectedState?.name || editJobForm.location || "";

    try {
      await apiFetch(`/placement/jobs/${editJobForm.id}`, {
        token,
        method: "PUT",
        body: {
          companyUserId: Number(editJobForm.companyUserId),
          title: editJobForm.title,
          description: editJobForm.description,
          location: locationValue,
          minCgpa: editJobForm.minCgpa === "" ? 0 : Number(editJobForm.minCgpa),
          ctcLpa: editJobForm.ctcLpa === "" ? 0 : Number(editJobForm.ctcLpa),
          eligibleBranches: selectedEditJobBranches.join(","),
          requiredSkills: editJobForm.requiredSkills,
          internshipStipend: editJobForm.internshipStipend === "" ? null : Number(editJobForm.internshipStipend),
          degreeLevel: editJobForm.degreeLevel || "",
          eligibleBatches: editJobForm.eligibleBatches || "",
        },
      });
      setToast("Job updated successfully");
      setShowEditJobModal(false);
      load();
    } catch (e2) {
      setToast(e2.message || "Unable to update job");
    }
  }

  // Derived lists for the Job Management screen. Splitting here (instead of
  // running two backend queries) keeps /placement/jobs as the single source of
  // truth and avoids a race where the two lists could disagree after an approve.
  const pendingJobs = useMemo(
    () => (placementJobs || []).filter((j) => String(j.status || "").toLowerCase() === "pending"),
    [placementJobs]
  );
  const rejectedJobs = useMemo(
    () => (placementJobs || []).filter((j) => String(j.status || "").toLowerCase() === "rejected"),
    [placementJobs]
  );

  async function approveJob(jobId) {
    try {
      await apiFetch(`/placement/jobs/${jobId}/approval`, {
        token,
        method: "PUT",
        body: { action: "approve" },
      });
      setToast("Job approved — now visible to students.");
      load();
    } catch (e2) {
      setToast(e2.message || "Unable to approve job");
    }
  }

  async function rejectJob(jobId) {
    const notes = window.prompt("Reason for rejection (optional):", "");
    if (notes === null) return; // cancelled
    try {
      await apiFetch(`/placement/jobs/${jobId}/approval`, {
        token,
        method: "PUT",
        body: { action: "reject", notes },
      });
      setToast("Job rejected.");
      load();
    } catch (e2) {
      setToast(e2.message || "Unable to reject job");
    }
  }

  async function saveBand(e) {
    e.preventDefault();
    try {
      await apiFetch("/admin/bands", {
        token,
        method: "POST",
        body: {
          bandName: bandForm.bandName.trim(),
          minCtc: bandForm.minCtc === "" ? 0 : Number(bandForm.minCtc),
          maxCtc: bandForm.maxCtc === "" ? null : Number(bandForm.maxCtc),
          offersAllowed: bandForm.offersAllowed === "" ? 1 : Number(bandForm.offersAllowed),
        },
      });
      setToast("Band rule saved");
      setBandForm({ bandName: "", minCtc: "", maxCtc: "", offersAllowed: "1" });
      load();
    } catch (e2) {
      setToast(e2.message || "Unable to save band");
    }
  }

  async function deleteBand(bandId) {
    try {
      await apiFetch(`/admin/bands/${bandId}`, { token, method: "DELETE" });
      setToast("Band removed");
      load();
    } catch (e2) {
      setToast(e2.message || "Unable to remove band");
    }
  }

  async function addDrive(e) {
    e.preventDefault();
    await apiFetch("/admin/drives", { token, method: "POST", body: driveForm });
    setToast("Drive published");
    setDriveForm({ title: "", driveDate: "", details: "" });
  }

  function addQuestion() {
    if (!qForm.question.trim() || !qForm.answer.trim()) {
      setToast("Question text and answer are required");
      return;
    }
    if (qForm.type === "mcq" && (!qForm.opt1 || !qForm.opt2)) {
      setToast("MCQ needs at least 2 options");
      return;
    }
    const options = qForm.type === "mcq"
      ? [qForm.opt1, qForm.opt2, qForm.opt3, qForm.opt4].filter(Boolean)
      : undefined;
    const q = { id: assessmentQuestions.length + 1, type: qForm.type, question: qForm.question.trim(), answer: qForm.answer.trim(), ...(options ? { options } : {}) };
    setAssessmentQuestions((prev) => [...prev, q]);
    setQForm({ type: qForm.type, question: "", opt1: "", opt2: "", opt3: "", opt4: "", answer: "" });
  }

  async function createAssessment() {
    if (!assessmentTitle.trim() || !assessmentQuestions.length) {
      setToast("Title and at least one question are required");
      return;
    }
    try {
      await apiFetch("/admin/assessments", { token, method: "POST", body: { title: assessmentTitle, questions: assessmentQuestions } });
      setToast("Assessment published successfully");
      setAssessmentTitle("");
      setAssessmentQuestions([]);
    } catch (e) {
      setToast(e.message);
    }
  }

  async function addStats(e) {
    e.preventDefault();
    await apiFetch("/admin/stats", {
      token,
      method: "POST",
      body: {
        year: Number(statsForm.year),
        placed: Number(statsForm.placed),
        totalStudents: Number(statsForm.totalStudents),
        topCompanies: statsForm.topCompanies,
      },
    });
    setToast("Placement statistics added");
    setStatsForm({ year: "", placed: "", totalStudents: "", topCompanies: "" });
  }

  return (
    <div className="app-bg">
      <div className="page-grid">
        <Sidebar label="Placement Admin" user={user} onLogout={onLogout}>
          {adminMenus.map((menu) => (
            <button
              key={menu}
              className={activeMenu === menu ? "tab active" : "tab"}
              onClick={() => setActiveMenu(menu)}
            >
              {menu}
            </button>
          ))}
        </Sidebar>

        <section className="content panel stack">
          {toast && <p className="toast">{toast}</p>}

          {activeMenu === "Dashboard" && (
            <>
              <h3>Placement Department Dashboard</h3>
              <div className="metric-grid admin-grid">
                <div className="metric-card"><p>Students</p><h3>{dashboardStats.totals.students ?? students.length}</h3></div>
                <div className="metric-card"><p>Companies</p><h3>{dashboardStats.totals.companies ?? companies.length}</h3></div>
                <div className="metric-card"><p>Avg CGPA</p><h3>{avgCgpa}</h3></div>
                <div className="metric-card"><p>Total Jobs</p><h3>{dashboardStats.totals.jobs ?? 0}</h3></div>
                <div className="metric-card"><p>Total Applications</p><h3>{dashboardStats.totals.applications ?? 0}</h3></div>
                <div className="metric-card"><p>Students Applied</p><h3>{dashboardStats.totals.unique_applicants ?? 0}</h3></div>
              </div>

              <div className="grid-2">
                <div className="card stack trend-panel jobs-panel">
                  <h4>Jobs Posted Trend (Last 6 Months)</h4>
                  <div className="chart-box trend-chart">
                    {(dashboardStats.jobsTrend || []).map((item) => {
                      const value = Number(item.count || 0);
                      const height = Math.max(12, Math.round((value / jobsTrendMax) * 100));
                      return (
                        <div key={`job-${item.label}`} className="chart-col">
                          <span className="chart-value">{value}</span>
                          <div className="chart-bar-wrap">
                            <div className="chart-bar jobs" style={{ height: `${height}%` }} />
                          </div>
                          <span className="chart-label">{item.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="card stack trend-panel applications-panel">
                  <h4>Student Applications Trend (Last 6 Months)</h4>
                  <div className="chart-box trend-chart">
                    {(dashboardStats.applicationsTrend || []).map((item) => {
                      const value = Number(item.count || 0);
                      const height = Math.max(12, Math.round((value / applicationsTrendMax) * 100));
                      return (
                        <div key={`app-${item.label}`} className="chart-col">
                          <span className="chart-value">{value}</span>
                          <div className="chart-bar-wrap">
                            <div className="chart-bar applications" style={{ height: `${height}%` }} />
                          </div>
                          <span className="chart-label">{item.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </>
          )}

          {activeMenu === "Student Management" && (
            <div className="card stack">
              <div className="section-head">
                <h3>Student List</h3>
                {user.role === "admin" && (
                  <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                    <button className="btn" onClick={downloadAllResumes}>Download All Resumes</button>
                    <button className="btn" onClick={downloadBulkStudentTemplate}>Download Template</button>
                    <label className="btn" style={{ cursor: "pointer", marginBottom: 0 }}>
                      Bulk Upload (Excel/CSV)
                      <input
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        style={{ display: "none" }}
                        onChange={(e) => {
                          const f = e.target.files && e.target.files[0];
                          e.target.value = "";
                          handleBulkStudentUpload(f);
                        }}
                      />
                    </label>
                    <button className="btn btn-main" onClick={() => setShowStudentModal(true)}>
                      Add Student
                    </button>
                  </div>
                )}
              </div>

              {!students.length && <p className="sub">No students found.</p>}
              {students.length > 0 && (
                <div className="excel-wrap">
                  <table className="excel-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Name</th>
                        <th>Email</th>
                        <th>Branch</th>
                        <th>CGPA</th>
                        <th>Skills</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {students.map((s, i) => (
                        <tr key={s.id}>
                          <td className="cell-num">{i + 1}</td>
                          <td>
                            <button
                              type="button"
                              onClick={() => viewStudentProfile(s.id)}
                              style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--accent, #1a73e8)", fontWeight: 700, textAlign: "left" }}
                            >
                              {s.name}
                            </button>
                          </td>
                          <td className="cell-muted">{s.email}</td>
                          <td>{s.branch || <span className="cell-empty">—</span>}</td>
                          <td className="cell-center">{s.cgpa ?? <span className="cell-empty">—</span>}</td>
                          <td className="cell-skills">{s.skills || <span className="cell-empty">—</span>}</td>
                          <td style={{ display: "flex", gap: "0.4rem" }}>
                            <button className="btn btn-sm" onClick={() => viewStudentProfile(s.id)}>View</button>
                            <button className="btn btn-sm" onClick={() => viewStudentResume(s.id)}>Resume</button>
                            <button className="btn danger btn-sm" onClick={() => removeStudent(s.id)}>Remove</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {showStudentModal && user.role === "admin" && (
                <div className="modal-backdrop" onClick={() => setShowStudentModal(false)}>
                  <div className="modal-card" onClick={(e) => e.stopPropagation()}>
                    <div className="section-head">
                      <h3>Add Student</h3>
                      <button className="btn" onClick={() => setShowStudentModal(false)}>Close</button>
                    </div>
                    <form className="stack" onSubmit={createStudentLogin}>
                      <label>
                        Name *
                        <input
                          value={studentForm.name}
                          onChange={(e) => setStudentForm({ ...studentForm, name: e.target.value })}
                          required
                        />
                      </label>
                      <label>
                        Email *
                        <input
                          type="email"
                          value={studentForm.email}
                          onChange={(e) => setStudentForm({ ...studentForm, email: e.target.value })}
                          required
                        />
                      </label>
                      <label>
                        Temporary Password *
                        <input
                          type="password"
                          value={studentForm.password}
                          onChange={(e) => setStudentForm({ ...studentForm, password: e.target.value })}
                          required
                        />
                      </label>
                      <div className="grid-2">
                        <label>
                          Branch *
                          <select
                            value={studentForm.branch}
                            onChange={(e) => setStudentForm({ ...studentForm, branch: e.target.value })}
                            required
                          >
                            <option value="">Select branch</option>
                            {BRANCH_DROPDOWN_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Degree Level *
                          <select
                            value={studentForm.degree_level}
                            onChange={(e) => setStudentForm({ ...studentForm, degree_level: e.target.value })}
                            required
                          >
                            <option value="">Select level</option>
                            <option value="UG">UG</option>
                            <option value="PG">PG</option>
                          </select>
                        </label>
                      </div>
                      <label>
                        CGPA *
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max="10"
                          value={studentForm.cgpa}
                          onChange={(e) => setStudentForm({ ...studentForm, cgpa: e.target.value })}
                          required
                        />
                      </label>
                      <button className="btn btn-main">Create Student</button>
                    </form>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeMenu === "Company Management" && (
            <div className="card stack">
              <div className="section-head">
                <h3>Company List</h3>
                <button className="btn btn-main" onClick={() => setShowCompanyModal(true)}>Add Company</button>
              </div>

              {!companies.length && <p className="sub">No companies found.</p>}
              {companies.length > 0 && (
                <div className="excel-wrap">
                  <table className="excel-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Company Name</th>
                        <th>Contact Name</th>
                        <th>Email</th>
                        <th>Description</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {companies.map((c, i) => (
                        <tr key={c.id}>
                          <td className="cell-num">{i + 1}</td>
                          <td><b>{c.company_name}</b></td>
                          <td>{c.name}</td>
                          <td className="cell-muted">{c.email}</td>
                          <td className="cell-skills">{c.description || <span className="cell-empty">—</span>}</td>
                          <td>
                            <button className="btn danger btn-sm" onClick={() => removeCompany(c.id)}>Remove</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {showCompanyModal && (
                <div className="modal-backdrop" onClick={() => setShowCompanyModal(false)}>
                  <div className="modal-card" onClick={(e) => e.stopPropagation()}>
                    <div className="section-head">
                      <h3>Add Company</h3>
                      <button className="btn" onClick={() => setShowCompanyModal(false)}>Close</button>
                    </div>
                    <form className="stack" onSubmit={createCompany}>
                      <input
                        placeholder="Company name"
                        value={companyForm.companyName}
                        onChange={(e) => setCompanyForm({ ...companyForm, companyName: e.target.value })}
                        required
                      />
                      <input
                        placeholder="Contact person name"
                        value={companyForm.name}
                        onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })}
                        required
                      />
                      <input
                        type="email"
                        placeholder="Login email"
                        value={companyForm.email}
                        onChange={(e) => setCompanyForm({ ...companyForm, email: e.target.value })}
                        required
                      />
                      <input
                        type="password"
                        placeholder="Temporary password"
                        value={companyForm.password}
                        onChange={(e) => setCompanyForm({ ...companyForm, password: e.target.value })}
                        required
                      />
                      <input
                        placeholder="Description (optional)"
                        value={companyForm.description}
                        onChange={(e) => setCompanyForm({ ...companyForm, description: e.target.value })}
                      />
                      <button className="btn btn-main">Create Company Account</button>
                    </form>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeMenu === "Job Management" && (
            <div className="stack">
              {/* Pending recruitment requests from companies — must be approved
                  before they become visible to students. */}
              {pendingJobs.length > 0 && (
                <div className="card stack">
                  <div className="section-head">
                    <h3>Pending Company Requests</h3>
                    <span className="pill">{pendingJobs.length} awaiting review</span>
                  </div>
                  <p className="sub">
                    Companies submitted these jobs for approval. Approve to make them visible to students.
                  </p>
                  <div className="excel-wrap">
                    <table className="excel-table">
                      <thead>
                        <tr>
                          <th>Company</th>
                          <th>Title</th>
                          <th>Location</th>
                          <th>Min CGPA</th>
                          <th>CTC (LPA)</th>
                          <th>Branches</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pendingJobs.map((j) => (
                          <tr key={j.id}>
                            <td><b>{j.company_name}</b></td>
                            <td>{j.title}</td>
                            <td>{j.location || <span className="cell-empty">—</span>}</td>
                            <td className="cell-center">{j.min_cgpa ?? 0}</td>
                            <td className="cell-center">
                              {j.ctc_lpa == null || Number(j.ctc_lpa) === 0
                                ? <span className="cell-empty">—</span>
                                : `${Number(j.ctc_lpa)} LPA`}
                            </td>
                            <td>{j.eligible_branches || <span className="cell-empty">All</span>}</td>
                            <td>
                              <div style={{ display: "flex", gap: "0.4rem" }}>
                                <button className="btn btn-sm btn-main" onClick={() => approveJob(j.id)}>Approve</button>
                                <button className="btn btn-sm danger" onClick={() => rejectJob(j.id)}>Reject</button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {rejectedJobs.length > 0 && (
                <div className="card stack">
                  <div className="section-head">
                    <h3>Rejected Company Requests</h3>
                    <span className="pill">{rejectedJobs.length} rejected</span>
                  </div>
                  <p className="sub">
                    These requests were rejected by placement. Companies can re-submit them after making changes.
                  </p>
                  <div className="excel-wrap">
                    <table className="excel-table">
                      <thead>
                        <tr>
                          <th>Company</th>
                          <th>Title</th>
                          <th>Location</th>
                          <th>Min CGPA</th>
                          <th>CTC (LPA)</th>
                          <th>Notes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rejectedJobs.map((j) => (
                          <tr key={j.id} className="job-row-rejected">
                            <td><b>{j.company_name}</b></td>
                            <td>{j.title}</td>
                            <td>{j.location || <span className="cell-empty">—</span>}</td>
                            <td className="cell-center">{j.min_cgpa ?? 0}</td>
                            <td className="cell-center">
                              {j.ctc_lpa == null || Number(j.ctc_lpa) === 0
                                ? <span className="cell-empty">—</span>
                                : `${Number(j.ctc_lpa)} LPA`}
                            </td>
                            <td>{j.approval_notes || <span className="cell-empty">—</span>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="card stack">
                <div className="section-head">
                  <h3>Placement Job Posting</h3>
                  <div style={{ display: "flex", gap: "0.5rem" }}>
                    <button className="btn" onClick={downloadAllResumes}>Download All Resumes</button>
                    <button className="btn btn-main" onClick={() => setShowJobModal(true)}>Post Job</button>
                  </div>
                </div>
                <p className="sub">Placement department posts auto-approved jobs here. Company-submitted jobs appear under Pending Company Requests until reviewed.</p>

                {!placementJobs.length && <p className="sub">No jobs posted yet.</p>}
                {placementJobs.length > 0 && (
                  <div className="excel-wrap">
                    <table className="excel-table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Company</th>
                          <th>Title</th>
                          <th>Location</th>
                          <th>Min CGPA</th>
                          <th>CTC (LPA)</th>
                          <th>Status</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {placementJobs.map((j, i) => (
                          <tr key={j.id}>
                            <td className="cell-num">{i + 1}</td>
                            <td><b>{j.company_name}</b></td>
                            <td>{j.title}</td>
                            <td>{j.location || <span className="cell-empty">—</span>}</td>
                            <td className="cell-center">{j.min_cgpa}</td>
                            <td className="cell-center">
                              {j.ctc_lpa == null || Number(j.ctc_lpa) === 0
                                ? <span className="cell-empty">—</span>
                                : `${Number(j.ctc_lpa)} LPA`}
                            </td>
                            <td className="cell-center">
                              <span className={`pill pill-${(j.status || "approved").toLowerCase()}`}>
                                {j.status || "approved"}
                              </span>
                            </td>
                            <td>
                              <div style={{ display: "flex", gap: "0.4rem" }}>
                                <button className="btn btn-sm" onClick={() => loadJobApplications(j.id)}>View Applicants</button>
                                <button className="btn btn-sm" onClick={() => openEditJobModal(j)}>Edit</button>
                                <button className="btn btn-sm" onClick={() => mailEligibleStudents(j.id)}>Mail Eligible</button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {selectedJobId > 0 && (
                <div className="card stack">
                  <h4>Applicants for Job ID {selectedJobId}</h4>
                  {!jobApplications.length && <p className="sub">No applicants yet.</p>}
                  {jobApplications.map((a) => (
                    <article className="card" key={a.id}>
                      <div className="card-top">
                        <h4>{a.name}</h4>
                        <span className="pill">CGPA {a.cgpa}</span>
                      </div>
                      <p>{a.email} · {a.branch}</p>
                      <p>Skills: {a.skills || "Not available"}</p>
                      <p>Projects: {a.projects || "Not available"}</p>
                      <p>Match: {a.match_percentage}% · Gap: {a.skill_gap || "None"}</p>
                    </article>
                  ))}
                </div>
              )}

              {showJobModal && (
                <div className="modal-backdrop" onClick={() => setShowJobModal(false)}>
                  <div className="modal-card" onClick={(e) => e.stopPropagation()}>
                    <div className="section-head">
                      <h3>Post Job</h3>
                      <button className="btn" onClick={() => setShowJobModal(false)}>Close</button>
                    </div>
                    <form className="stack" onSubmit={createPlacementJob}>
                      <label>
                        Company *
                        <select
                          value={jobForm.companyUserId}
                          onChange={(e) => setJobForm({ ...jobForm, companyUserId: e.target.value })}
                          required
                        >
                          <option value="">Select company</option>
                          {companies.map((c) => (
                            <option key={c.id} value={c.id}>{c.company_name}</option>
                          ))}
                        </select>
                      </label>
                      <input
                        placeholder="Job title"
                        value={jobForm.title}
                        onChange={(e) => setJobForm({ ...jobForm, title: e.target.value })}
                        required
                      />
                      <textarea
                        placeholder="Job description"
                        value={jobForm.description}
                        onChange={(e) => setJobForm({ ...jobForm, description: e.target.value })}
                        required
                      />
                      <div className="grid-2">
                        <label>
                          State
                          <select
                            value={selectedJobStateIso}
                            onChange={(e) => {
                              setSelectedJobStateIso(e.target.value);
                              setSelectedJobDistrictCity("");
                            }}
                          >
                            <option value="">Select state</option>
                            {indiaStates.map((s) => (
                              <option key={s.isoCode} value={s.isoCode}>{s.name}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          District / City
                          <select
                            value={selectedJobDistrictCity}
                            onChange={(e) => setSelectedJobDistrictCity(e.target.value)}
                            disabled={!selectedJobStateIso}
                          >
                            <option value="">Select district/city</option>
                            {indiaDistrictCityOptions.map((c) => (
                              <option key={`${c.name}-${c.latitude}-${c.longitude}`} value={c.name}>{c.name}</option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <div className="grid-2">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max="10"
                          placeholder="Min CGPA"
                          value={jobForm.minCgpa}
                          onChange={(e) => setJobForm({ ...jobForm, minCgpa: e.target.value })}
                        />
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          placeholder="CTC (LPA)"
                          value={jobForm.ctcLpa}
                          onChange={(e) => setJobForm({ ...jobForm, ctcLpa: e.target.value })}
                        />
                      </div>
                      <label>
                        Eligible Branches (Multiple Selection)
                        <div className="input-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
                          {BRANCH_DROPDOWN_OPTIONS.map((opt) => (
                            <label
                              key={opt.value}
                              style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontWeight: 500 }}
                            >
                              <input
                                type="checkbox"
                                style={{ width: "auto" }}
                                checked={selectedJobBranches.includes(opt.value)}
                                onChange={() => toggleJobBranch(opt.value)}
                              />
                              {opt.label}
                            </label>
                          ))}
                        </div>
                        <p className="sub">
                          {selectedJobBranches.length
                            ? `Selected: ${selectedJobBranches.join(", ")}`
                            : "No branch selected = all branches eligible"}
                        </p>
                      </label>
                      <div className="grid-2">
                        <label>
                          Degree Level
                          <select
                            value={jobForm.degreeLevel}
                            onChange={(e) => setJobForm({ ...jobForm, degreeLevel: e.target.value })}
                          >
                            <option value="">Any (UG + PG)</option>
                            <option value="UG">UG only</option>
                            <option value="PG">PG only</option>
                          </select>
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="Internship stipend (₹/month, optional)"
                          value={jobForm.internshipStipend}
                          onChange={(e) => setJobForm({ ...jobForm, internshipStipend: e.target.value })}
                        />
                      </div>
                      <input
                        placeholder="Eligible batches (e.g. 2025,2026)"
                        value={jobForm.eligibleBatches}
                        onChange={(e) => setJobForm({ ...jobForm, eligibleBatches: e.target.value })}
                      />
                      <input
                        placeholder="Required skills (comma separated)"
                        value={jobForm.requiredSkills}
                        onChange={(e) => setJobForm({ ...jobForm, requiredSkills: e.target.value })}
                      />
                      <button className="btn btn-main">Create Job</button>
                    </form>
                  </div>
                </div>
              )}

              {showEditJobModal && (
                <div className="modal-backdrop" onClick={() => setShowEditJobModal(false)}>
                  <div className="modal-card" onClick={(e) => e.stopPropagation()}>
                    <div className="section-head">
                      <h3>Edit Job</h3>
                      <button className="btn" onClick={() => setShowEditJobModal(false)}>Close</button>
                    </div>
                    <form className="stack" onSubmit={updatePlacementJob}>
                      <label>
                        Company *
                        <select
                          value={editJobForm.companyUserId}
                          onChange={(e) => setEditJobForm({ ...editJobForm, companyUserId: e.target.value })}
                          required
                        >
                          <option value="">Select company</option>
                          {companies.map((c) => (
                            <option key={c.id} value={c.id}>{c.company_name}</option>
                          ))}
                        </select>
                      </label>

                      <input
                        placeholder="Job title"
                        value={editJobForm.title}
                        onChange={(e) => setEditJobForm({ ...editJobForm, title: e.target.value })}
                        required
                      />

                      <textarea
                        placeholder="Job description"
                        value={editJobForm.description}
                        onChange={(e) => setEditJobForm({ ...editJobForm, description: e.target.value })}
                        required
                      />

                      <div className="grid-2">
                        <label>
                          State
                          <select
                            value={selectedEditJobStateIso}
                            onChange={(e) => {
                              setSelectedEditJobStateIso(e.target.value);
                              setSelectedEditJobDistrictCity("");
                            }}
                          >
                            <option value="">Select state</option>
                            {indiaStates.map((s) => (
                              <option key={s.isoCode} value={s.isoCode}>{s.name}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          District / City
                          <select
                            value={selectedEditJobDistrictCity}
                            onChange={(e) => setSelectedEditJobDistrictCity(e.target.value)}
                            disabled={!selectedEditJobStateIso}
                          >
                            <option value="">Select district/city</option>
                            {indiaDistrictCityOptionsForEdit.map((c) => (
                              <option key={`${c.name}-${c.latitude}-${c.longitude}`} value={c.name}>{c.name}</option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <div className="grid-2">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max="10"
                          placeholder="Min CGPA"
                          value={editJobForm.minCgpa}
                          onChange={(e) => setEditJobForm({ ...editJobForm, minCgpa: e.target.value })}
                        />
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          placeholder="CTC (LPA)"
                          value={editJobForm.ctcLpa}
                          onChange={(e) => setEditJobForm({ ...editJobForm, ctcLpa: e.target.value })}
                        />
                      </div>

                      <label>
                        Eligible Branches (Multiple Selection)
                        <div className="input-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
                          {BRANCH_DROPDOWN_OPTIONS.map((opt) => (
                            <label
                              key={opt.value}
                              style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontWeight: 500 }}
                            >
                              <input
                                type="checkbox"
                                style={{ width: "auto" }}
                                checked={selectedEditJobBranches.includes(opt.value)}
                                onChange={() => toggleEditJobBranch(opt.value)}
                              />
                              {opt.label}
                            </label>
                          ))}
                        </div>
                        <p className="sub">
                          {selectedEditJobBranches.length
                            ? `Selected: ${selectedEditJobBranches.join(", ")}`
                            : "No branch selected = all branches eligible"}
                        </p>
                      </label>

                      <div className="grid-2">
                        <label>
                          Degree Level
                          <select
                            value={editJobForm.degreeLevel}
                            onChange={(e) => setEditJobForm({ ...editJobForm, degreeLevel: e.target.value })}
                          >
                            <option value="">Any (UG + PG)</option>
                            <option value="UG">UG only</option>
                            <option value="PG">PG only</option>
                          </select>
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="Internship stipend (₹/month, optional)"
                          value={editJobForm.internshipStipend}
                          onChange={(e) => setEditJobForm({ ...editJobForm, internshipStipend: e.target.value })}
                        />
                      </div>
                      <input
                        placeholder="Eligible batches (e.g. 2025,2026)"
                        value={editJobForm.eligibleBatches}
                        onChange={(e) => setEditJobForm({ ...editJobForm, eligibleBatches: e.target.value })}
                      />
                      <input
                        placeholder="Required skills (comma separated)"
                        value={editJobForm.requiredSkills}
                        onChange={(e) => setEditJobForm({ ...editJobForm, requiredSkills: e.target.value })}
                      />

                      <button className="btn btn-main">Update Job</button>
                    </form>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeMenu === "User Management" && user.role === "admin" && (
            <div className="card stack">
              <div className="section-head">
                <h3>All User Accounts</h3>
                <button className="btn btn-main" onClick={() => setShowUserModal(true)}>Add User</button>
              </div>

              {!allUsers.length && <p className="sub">No user accounts found.</p>}
              {allUsers.length > 0 && (
                <div className="excel-wrap">
                  <table className="excel-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Name</th>
                        <th>Email</th>
                        <th>Role</th>
                        <th>Company Name</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {allUsers.map((u, i) => (
                        <tr key={u.id}>
                          <td className="cell-num">{i + 1}</td>
                          <td><b>{u.name}</b></td>
                          <td className="cell-muted">{u.email}</td>
                          <td><span className="pill">{u.role}</span></td>
                          <td>{u.company_name || <span className="cell-empty">—</span>}</td>
                          <td style={{ display: "flex", gap: "0.4rem" }}>
                            <button className="btn btn-sm" onClick={() => openEditUserModal(u)}>Edit</button>
                            {u.id !== user.id && (
                              <button className="btn danger btn-sm" onClick={() => removeUser(u.id)}>Remove</button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {showUserModal && (
                <div className="modal-backdrop" onClick={() => setShowUserModal(false)}>
                  <div className="modal-card" onClick={(e) => e.stopPropagation()}>
                    <div className="section-head">
                      <h3>Create User Account</h3>
                      <button className="btn" onClick={() => setShowUserModal(false)}>Close</button>
                    </div>
                    <form className="stack" onSubmit={createUser}>
                      <input
                        placeholder="Full name"
                        value={userForm.name}
                        onChange={(e) => setUserForm({ ...userForm, name: e.target.value })}
                        required
                      />
                      <input
                        type="email"
                        placeholder="Email"
                        value={userForm.email}
                        onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                        required
                      />
                      <select
                        value={userForm.role}
                        onChange={(e) => setUserForm({ ...userForm, role: e.target.value })}
                      >
                        <option value="student">Student</option>
                        <option value="company">Company</option>
                        <option value="placement_dept">Placement Department</option>
                        <option value="admin">Admin</option>
                      </select>
                      {userForm.role === "company" && (
                        <>
                          <input
                            placeholder="Company name"
                            value={userForm.companyName}
                            onChange={(e) => setUserForm({ ...userForm, companyName: e.target.value })}
                            required
                          />
                          <input
                            placeholder="Company description (optional)"
                            value={userForm.companyDescription}
                            onChange={(e) => setUserForm({ ...userForm, companyDescription: e.target.value })}
                          />
                        </>
                      )}
                      <input
                        type="password"
                        placeholder="Temporary password"
                        value={userForm.password}
                        onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                        required
                      />
                      <button className="btn btn-main">Create Account</button>
                    </form>
                  </div>
                </div>
              )}

              {showEditUserModal && (
                <div className="modal-backdrop" onClick={() => setShowEditUserModal(false)}>
                  <div className="modal-card" onClick={(e) => e.stopPropagation()}>
                    <div className="section-head">
                      <h3>Edit User</h3>
                      <button className="btn" onClick={() => setShowEditUserModal(false)}>Close</button>
                    </div>
                    <form className="stack" onSubmit={updateUser}>
                      <input
                        placeholder="Full name"
                        value={editUserForm.name}
                        onChange={(e) => setEditUserForm({ ...editUserForm, name: e.target.value })}
                        required
                      />
                      <input
                        type="email"
                        placeholder="Email"
                        value={editUserForm.email}
                        onChange={(e) => setEditUserForm({ ...editUserForm, email: e.target.value })}
                        required
                      />
                      <input value={editUserForm.role} disabled />
                      {editUserForm.role === "company" && (
                        <>
                          <input
                            placeholder="Company name"
                            value={editUserForm.companyName}
                            onChange={(e) => setEditUserForm({ ...editUserForm, companyName: e.target.value })}
                          />
                          <input
                            placeholder="Company description (optional)"
                            value={editUserForm.companyDescription}
                            onChange={(e) => setEditUserForm({ ...editUserForm, companyDescription: e.target.value })}
                          />
                        </>
                      )}
                      <input
                        type="password"
                        placeholder="New password (leave empty to keep current)"
                        value={editUserForm.password}
                        onChange={(e) => setEditUserForm({ ...editUserForm, password: e.target.value })}
                      />
                      <button className="btn btn-main">Save Changes</button>
                    </form>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeMenu === "Placement Dept Management" && user.role === "admin" && (
            <div className="card stack">
              <div className="section-head">
                <h3>Placement Dept Users</h3>
                <button className="btn btn-main" onClick={() => setShowPlacementDeptModal(true)}>Add Member</button>
              </div>

              {!placementDeptUsers.length && <p className="sub">No placement department users found.</p>}
              {placementDeptUsers.length > 0 && (
                <div className="excel-wrap">
                  <table className="excel-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Name</th>
                        <th>Email</th>
                        <th>Role</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {placementDeptUsers.map((p, i) => (
                        <tr key={p.id}>
                          <td className="cell-num">{i + 1}</td>
                          <td><b>{p.name}</b></td>
                          <td className="cell-muted">{p.email}</td>
                          <td><span className="pill">Placement Dept</span></td>
                          <td>
                            <button className="btn danger btn-sm" onClick={() => removePlacementDept(p.id)}>Remove</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {showPlacementDeptModal && (
                <div className="modal-backdrop" onClick={() => setShowPlacementDeptModal(false)}>
                  <div className="modal-card" onClick={(e) => e.stopPropagation()}>
                    <div className="section-head">
                      <h3>Add Placement Dept Member</h3>
                      <button className="btn" onClick={() => setShowPlacementDeptModal(false)}>Close</button>
                    </div>
                    <form className="stack" onSubmit={async (e) => { await createPlacementDept(e); setShowPlacementDeptModal(false); }}>
                      <input
                        placeholder="Full name"
                        value={placementDeptForm.name}
                        onChange={(e) => setPlacementDeptForm({ ...placementDeptForm, name: e.target.value })}
                        required
                      />
                      <input
                        type="email"
                        placeholder="Email"
                        value={placementDeptForm.email}
                        onChange={(e) => setPlacementDeptForm({ ...placementDeptForm, email: e.target.value })}
                        required
                      />
                      <input
                        type="password"
                        placeholder="Password"
                        value={placementDeptForm.password}
                        onChange={(e) => setPlacementDeptForm({ ...placementDeptForm, password: e.target.value })}
                        required
                      />
                      <button className="btn btn-main">Create Account</button>
                    </form>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeMenu === "Resume Template" && (
                        <div className="card stack">
                          <div className="section-head">
                            <h3>Resume Template Fields</h3>
                            <button className="btn btn-main" onClick={() => setShowTemplateFieldModal(true)}>Add Field</button>
                          </div>
                          <p className="sub">Define the fields students fill in their profile. These fields auto-generate the resume.</p>

                          {!adminTemplateFields.length && <p className="sub">No fields defined yet.</p>}
                          {adminTemplateFields.length > 0 && (
                            <div className="excel-wrap">
                              <table className="excel-table">
                                <thead>
                                  <tr>
                                    <th>Order</th>
                                    <th>Label</th>
                                    <th>Key</th>
                                    <th>Type</th>
                                    <th>Section</th>
                                    <th>Required</th>
                                    <th>Status</th>
                                    <th>Action</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {adminTemplateFields.map((f) => (
                                    <tr key={f.id}>
                                      <td className="cell-num">{f.field_order}</td>
                                      <td><b>{f.field_label}</b></td>
                                      <td className="cell-muted">{f.field_key}</td>
                                      <td>{f.field_type}</td>
                                      <td>{f.section}</td>
                                      <td className="cell-center">{f.required ? "✓" : "—"}</td>
                                      <td>
                                        <button
                                          className={`btn btn-sm ${f.active ? "" : "danger"}`}
                                          onClick={() => toggleTemplateField(f.id, f.active)}
                                        >
                                          {f.active ? "Active" : "Hidden"}
                                        </button>
                                      </td>
                                      <td>
                                        <button className="btn danger btn-sm" onClick={() => deleteTemplateField(f.id)}>Delete</button>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}

                          {showTemplateFieldModal && (
                            <div className="modal-backdrop" onClick={() => setShowTemplateFieldModal(false)}>
                              <div className="modal-card" onClick={(e) => e.stopPropagation()}>
                                <div className="section-head">
                                  <h3>Add Resume Field</h3>
                                  <button className="btn" onClick={() => setShowTemplateFieldModal(false)}>Close</button>
                                </div>
                                <form className="stack" onSubmit={addTemplateField}>
                                  <input
                                    placeholder="Field label (e.g. Phone Number, LinkedIn URL)"
                                    value={templateFieldForm.fieldLabel}
                                    onChange={(e) => setTemplateFieldForm({ ...templateFieldForm, fieldLabel: e.target.value })}
                                    required
                                  />
                                  <select
                                    value={templateFieldForm.fieldType}
                                    onChange={(e) => setTemplateFieldForm({ ...templateFieldForm, fieldType: e.target.value })}
                                  >
                                    <option value="text">Text (single line)</option>
                                    <option value="textarea">Long Text (textarea)</option>
                                    <option value="number">Number</option>
                                  </select>
                                  <input
                                    placeholder="Section name (e.g. Personal, Academic, Technical)"
                                    value={templateFieldForm.section}
                                    onChange={(e) => setTemplateFieldForm({ ...templateFieldForm, section: e.target.value })}
                                    required
                                  />
                                  <label style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                                    <input
                                      type="checkbox"
                                      style={{ width: "auto" }}
                                      checked={templateFieldForm.required}
                                      onChange={(e) => setTemplateFieldForm({ ...templateFieldForm, required: e.target.checked })}
                                    />
                                    Required field
                                  </label>
                                  <button className="btn btn-main">Add Field</button>
                                </form>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

          {activeMenu === "Assessments" && (
            <div className="stack">
              <div>
                <h3>Job Assessments</h3>
                <p className="sub">
                  Generate an AI assessment for each job. Claude runs <b>once per job</b> — all students share the same questions.
                  Enable or disable student access per job.
                </p>
              </div>

              {jaJobs.length === 0 && (
                <div className="card" style={{ textAlign: "center", padding: "2rem" }}>
                  <p className="sub">No jobs found. Post a job first via Job Management.</p>
                </div>
              )}

              {jaJobs.map((j) => {
                const hasTemplate = !!j.template_id;
                const isEnabled = !!j.enabled;
                const isGenerating = jaGenerating === j.id;
                const previewQuestions = Array.isArray(j.questions_json) ? j.questions_json.slice(0, 3) : [];
                return (
                  <article key={j.id} className="card">
                    <div className="card-top">
                      <div>
                        <h4>{j.title}</h4>
                        <p className="sub" style={{ marginTop: "0.15rem" }}>{j.company_name}</p>
                      </div>
                      <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
                        {hasTemplate && (
                          <span className="pill" style={{ background: isEnabled ? "#dcfce7" : "#fef3c7", color: isEnabled ? "#16a34a" : "#92400e" }}>
                            {isEnabled ? `Active · ${j.question_count} Qs` : `Deactive · ${j.question_count} Qs`}
                          </span>
                        )}
                        {!hasTemplate && <span className="pill">Not generated</span>}
                      </div>
                    </div>

                    {j.required_skills && (
                      <p className="sub" style={{ fontSize: "0.8rem", marginBottom: "0.4rem" }}>Skills: {j.required_skills}</p>
                    )}

                    {hasTemplate && j.generated_at && (
                      <p className="sub" style={{ fontSize: "0.78rem" }}>
                        Generated: {new Date(j.generated_at).toLocaleString()}
                      </p>
                    )}

                    {hasTemplate && previewQuestions.length > 0 && (
                      <div className="card" style={{ marginTop: "0.6rem", background: "#fafafa" }}>
                        <p style={{ fontWeight: 600, marginBottom: "0.35rem" }}>Preview</p>
                        {previewQuestions.map((q, idx) => (
                          <div key={q.id || idx} style={{ marginBottom: "0.45rem" }}>
                            <p style={{ marginBottom: "0.2rem" }}>
                              <span className="pill" style={{ marginRight: "0.35rem" }}>{q.type || "question"}</span>
                              {idx + 1}. {q.question}
                            </p>
                            {q.type === "mcq" && Array.isArray(q.options) && q.options.length > 0 && (
                              <p className="sub" style={{ fontSize: "0.78rem" }}>Options: {q.options.join(" | ")}</p>
                            )}
                          </div>
                        ))}
                        {Number(j.question_count || 0) > previewQuestions.length && (
                          <p className="sub" style={{ fontSize: "0.78rem", marginTop: "0.2rem" }}>
                            +{Number(j.question_count) - previewQuestions.length} more questions
                          </p>
                        )}
                      </div>
                    )}

                    <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.6rem", flexWrap: "wrap" }}>
                      <button
                        className="btn btn-main"
                        disabled={isGenerating}
                        onClick={() => generateJaTemplate(j.id)}
                      >
                        {isGenerating ? "Generating…" : hasTemplate ? "Regenerate" : "Generate Assessment"}
                      </button>

                      {hasTemplate && (
                        <button
                          className={isEnabled ? "btn danger" : "btn"}
                          onClick={() => toggleJaTemplate(j.id, isEnabled)}
                        >
                          {isEnabled ? "Deactive" : "Active"}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {activeMenu === "Band Rules" && (
            <div className="stack">
              <form className="stack card" onSubmit={saveBand}>
                <h3>CTC Band Rule</h3>
                <p className="sub">
                  Bands classify jobs by CTC (LPA) and cap how many offers a student may accept per band.
                  Leave <b>Max CTC</b> blank for the top-most band (no upper limit).
                </p>
                <input
                  placeholder="Band name (e.g. 10 to 20 LPA)"
                  value={bandForm.bandName}
                  onChange={(e) => setBandForm({ ...bandForm, bandName: e.target.value })}
                  required
                />
                <div className="grid-2">
                  <label>
                    Min CTC (LPA)
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      placeholder="0"
                      value={bandForm.minCtc}
                      onChange={(e) => setBandForm({ ...bandForm, minCtc: e.target.value })}
                      required
                    />
                  </label>
                  <label>
                    Max CTC (LPA)
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      placeholder="(no upper bound)"
                      value={bandForm.maxCtc}
                      onChange={(e) => setBandForm({ ...bandForm, maxCtc: e.target.value })}
                    />
                  </label>
                </div>
                <label>
                  Offers allowed per student in this band
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={bandForm.offersAllowed}
                    onChange={(e) => setBandForm({ ...bandForm, offersAllowed: e.target.value })}
                    required
                  />
                </label>
                <button className="btn btn-main">Save Band</button>
              </form>

              <div className="card stack">
                <h4>Existing Bands</h4>
                {!bands.length && <p className="sub">No bands configured yet.</p>}
                {bands.length > 0 && (
                  <div className="excel-wrap">
                    <table className="excel-table">
                      <thead>
                        <tr>
                          <th>Band</th>
                          <th>Min CTC</th>
                          <th>Max CTC</th>
                          <th>Offers / Student</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bands.map((b) => (
                          <tr key={b.id}>
                            <td><b>{b.band_name}</b></td>
                            <td className="cell-center">{Number(b.min_ctc ?? 0)} LPA</td>
                            <td className="cell-center">
                              {b.max_ctc == null ? <span className="cell-empty">—</span> : `${Number(b.max_ctc)} LPA`}
                            </td>
                            <td className="cell-center">{b.offers_allowed ?? 1}</td>
                            <td>
                              <button className="btn btn-sm danger" onClick={() => deleteBand(b.id)}>Remove</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeMenu === "Drives" && (
            <form className="stack card" onSubmit={addDrive}>
              <h3>Publish Upcoming Drive</h3>
              <input placeholder="Drive title" value={driveForm.title} onChange={(e) => setDriveForm({ ...driveForm, title: e.target.value })} required />
              <input type="date" value={driveForm.driveDate} onChange={(e) => setDriveForm({ ...driveForm, driveDate: e.target.value })} required />
              <textarea placeholder="Details" value={driveForm.details} onChange={(e) => setDriveForm({ ...driveForm, details: e.target.value })} />
              <button className="btn">Publish Drive</button>
            </form>
          )}

          {activeMenu === "Student Feedback" && (() => {
            const feedbackUrl = `${window.location.origin}/feedback`;
            const avg = (key) => {
              const vals = publicFeedback.map((r) => r[key]).filter((v) => v != null);
              if (!vals.length) return null;
              return (vals.reduce((a, b) => a + Number(b), 0) / vals.length).toFixed(1);
            };
            const placementAvg = avg("placement_rating");
            const appAvg = avg("app_rating");
            const Stars = ({ n }) => (
              <span style={{ color: "#f59e0b", letterSpacing: "0.1em" }}>
                {"★★★★★".slice(0, n || 0)}<span style={{ color: "#d1d5db" }}>{"★★★★★".slice(n || 0)}</span>
              </span>
            );
            return (
              <div className="stack">
                <div className="card stack">
                  <div className="section-head">
                    <h3>Student Feedback Link</h3>
                    <button className="btn" onClick={loadPublicFeedback}>Refresh</button>
                  </div>
                  <p className="sub">Share this URL with seniors / alumni — no login needed.</p>
                  <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
                    <input readOnly value={feedbackUrl} style={{ flex: 1, minWidth: 280, fontFamily: "monospace" }} />
                    <button
                      className="btn"
                      onClick={() => {
                        navigator.clipboard?.writeText(feedbackUrl);
                        setToast("Link copied to clipboard.");
                      }}
                    >
                      Copy Link
                    </button>
                    <a className="btn" href={feedbackUrl} target="_blank" rel="noreferrer">Open</a>
                  </div>
                </div>

                <div className="metric-grid">
                  <div className="metric-card"><p>Total Responses</p><h3>{publicFeedback.length}</h3></div>
                  <div className="metric-card"><p>Avg Placement Rating</p><h3>{placementAvg ?? "—"}</h3></div>
                  <div className="metric-card"><p>Avg App Rating</p><h3>{appAvg ?? "—"}</h3></div>
                </div>

                <div className="card stack">
                  <h3>Responses</h3>
                  {!publicFeedback.length && <p className="sub">No feedback yet.</p>}
                  {publicFeedback.map((r) => (
                    <article key={r.id} className="card" style={{ background: "#fafafa" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: "0.5rem" }}>
                        <div>
                          <strong>{r.author_name}</strong>
                          {r.batch ? <span className="sub"> · Batch {r.batch}</span> : null}
                          {r.company ? <span className="sub"> · {r.company}</span> : null}
                          {r.email ? <span className="sub"> · {r.email}</span> : null}
                        </div>
                        <span className="sub">{new Date(r.created_at).toLocaleString()}</span>
                      </div>

                      {(r.placement_feedback || r.placement_rating) && (
                        <div style={{ marginTop: "0.6rem" }}>
                          <p style={{ margin: 0, fontWeight: 600 }}>
                            Placement Process <Stars n={r.placement_rating} />
                          </p>
                          {r.placement_feedback && <p style={{ whiteSpace: "pre-wrap", margin: "0.3rem 0 0" }}>{r.placement_feedback}</p>}
                        </div>
                      )}

                      {(r.app_feedback || r.app_rating) && (
                        <div style={{ marginTop: "0.6rem" }}>
                          <p style={{ margin: 0, fontWeight: 600 }}>
                            Application / Portal <Stars n={r.app_rating} />
                          </p>
                          {r.app_feedback && <p style={{ whiteSpace: "pre-wrap", margin: "0.3rem 0 0" }}>{r.app_feedback}</p>}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </div>
            );
          })()}

          {activeMenu === "Statistics" && (
            <form className="stack card" onSubmit={addStats}>
              <h3>Add Placement Statistics</h3>
              <input type="number" placeholder="Year" value={statsForm.year} onChange={(e) => setStatsForm({ ...statsForm, year: e.target.value })} required />
              <input type="number" placeholder="Students placed" value={statsForm.placed} onChange={(e) => setStatsForm({ ...statsForm, placed: e.target.value })} required />
              <input type="number" placeholder="Total students" value={statsForm.totalStudents} onChange={(e) => setStatsForm({ ...statsForm, totalStudents: e.target.value })} required />
              <input placeholder="Top companies" value={statsForm.topCompanies} onChange={(e) => setStatsForm({ ...statsForm, topCompanies: e.target.value })} />
              <button className="btn">Save Stats</button>
            </form>
          )}

          {activeMenu === "AI Insights" && (
            <div className="ai-insights-wrap stack">
              <h3>How well is the AI working?</h3>
              <p className="muted" style={{ margin: "-0.4rem 0 0.4rem" }}>
                Simple view of what the AI has been doing and how accurate it is.
              </p>
              {modelMetricsLoading && !modelMetrics && <p className="muted">Loading…</p>}
              {modelMetrics && (() => {
                const m = modelMetrics;
                const matchBuckets = m.match?.buckets || [];
                const matchMax = Math.max(1, ...matchBuckets.map((b) => b.count));
                const recoTotal = Math.max(1, (m.interview?.recommendations || []).reduce((a, r) => a + Number(r.count || 0), 0));
                const dims = m.interview?.avgDimensions || {};
                const dimItems = [
                  { key: "technicalDepthScore", label: "Technical skills" },
                  { key: "communicationScore", label: "Communication" },
                  { key: "problemSolvingScore", label: "Problem solving" },
                  { key: "roleFitScore", label: "Fit for the job" },
                ];
                const assess = m.assessment || {};
                const assessTotal = Number(assess.total || 0);
                const passRate = assessTotal ? Math.round((Number(assess.passed || 0) / assessTotal) * 100) : 0;
                const calibBands = m.calibration || [];
                const trends = m.placementTrends || [];
                const trendsMax = Math.max(1, ...trends.map((t) => Number(t.placed || 0)));

                const bandLabels = { low: "Weak match (below 40%)", mid: "Okay match (40–69%)", high: "Strong match (70%+)" };
                const bucketLabels = {
                  "0-19": "Very weak (0–19%)",
                  "20-39": "Weak (20–39%)",
                  "40-59": "Okay (40–59%)",
                  "60-79": "Good (60–79%)",
                  "80-100": "Excellent (80–100%)",
                };
                const recoLabels = {
                  hire: "Recommended for hiring",
                  review: "Needs a closer look",
                  reject: "Not a fit",
                };

                return (
                  <>
                    <div className="kpi-grid">
                      <div className="kpi-card"><span>Jobs the AI has checked for students</span><strong>{m.match?.total || 0}</strong></div>
                      <div className="kpi-card"><span>Average match score</span><strong>{m.match?.avgScore || 0}%</strong></div>
                      <div className="kpi-card"><span>Interviews the AI reviewed</span><strong>{m.interview?.total || 0}</strong></div>
                      <div className="kpi-card"><span>Students passing online tests</span><strong>{passRate}%</strong></div>
                    </div>

                    <div className="card">
                      <h4>How good are the matches between students and jobs?</h4>
                      <p className="muted" style={{ margin: "0 0 0.75rem" }}>
                        For every student-job pair, the AI gave a match score. Here&apos;s how those scores are spread.
                        Ideally we want more bars on the right side (good / excellent).
                      </p>
                      {matchBuckets.length ? (
                        <div className="bar-chart">
                          {matchBuckets.map((b) => (
                            <div key={b.bucket} className="bar-row">
                              <span className="bar-label">{bucketLabels[b.bucket] || b.bucket}</span>
                              <div className="bar-track"><div className="bar-fill bar-fill-brand" style={{ width: `${(b.count / matchMax) * 100}%` }} /></div>
                              <span className="bar-value">{b.count} jobs</span>
                            </div>
                          ))}
                        </div>
                      ) : <p className="muted">No match scores yet. Once students open the Jobs tab, the AI will start scoring and numbers will show up here.</p>}
                    </div>

                    <div className="card">
                      <h4>What did the AI suggest after each interview?</h4>
                      <p className="muted" style={{ margin: "0 0 0.75rem" }}>
                        After every interview, the AI gives one of three opinions. This shows how often it picks each one.
                      </p>
                      {(m.interview?.recommendations || []).length ? (
                        <div className="bar-chart">
                          {m.interview.recommendations.map((r) => {
                            const pct = Math.round((Number(r.count) / recoTotal) * 100);
                            const tone = r.recommendation === "hire" ? "bar-fill-positive"
                              : r.recommendation === "reject" ? "bar-fill-negative"
                              : "bar-fill-neutral";
                            return (
                              <div key={r.recommendation} className="bar-row">
                                <span className="bar-label">{recoLabels[r.recommendation] || r.recommendation}</span>
                                <div className="bar-track"><div className={`bar-fill ${tone}`} style={{ width: `${pct}%` }} /></div>
                                <span className="bar-value">{r.count} ({pct}%)</span>
                              </div>
                            );
                          })}
                        </div>
                      ) : <p className="muted">No interview reports yet. Once students finish an AI interview, results show up here.</p>}
                    </div>

                    <div className="card">
                      <h4>Average student interview scores (out of 10)</h4>
                      <p className="muted" style={{ margin: "0 0 0.75rem" }}>
                        The AI rates every student on four things after an interview. Here&apos;s the average score for each.
                      </p>
                      <div className="bar-chart">
                        {dimItems.map((d) => {
                          const v = Number(dims[d.key] || 0);
                          const pct = Math.min(100, v * 10);
                          return (
                            <div key={d.key} className="bar-row">
                              <span className="bar-label">{d.label}</span>
                              <div className="bar-track"><div className="bar-fill bar-fill-brand" style={{ width: `${pct}%` }} /></div>
                              <span className="bar-value">{v.toFixed(1)} / 10</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="card">
                      <h4>Is the AI&apos;s match score actually correct?</h4>
                      <p className="muted" style={{ margin: "0 0 0.75rem" }}>
                        When the AI said a student was a <em>strong match</em> for a job, did they actually get selected?
                        If the selection rate is higher for strong matches, the AI is doing its job.
                      </p>
                      {calibBands.length ? (
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>AI&apos;s opinion</th>
                              <th>Students applied</th>
                              <th>Got selected</th>
                              <th>Got rejected</th>
                              <th>Success rate</th>
                            </tr>
                          </thead>
                          <tbody>
                            {calibBands.map((row) => {
                              const rate = Number(row.total) ? Math.round((Number(row.selected) / Number(row.total)) * 100) : 0;
                              return (
                                <tr key={row.band}>
                                  <td>{bandLabels[row.band] || row.band}</td>
                                  <td>{row.total}</td>
                                  <td>{row.selected}</td>
                                  <td>{row.rejected}</td>
                                  <td><strong>{rate}%</strong></td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      ) : <p className="muted">Not enough application results yet to compare the AI&apos;s scores with real outcomes.</p>}
                    </div>

                    <div className="card">
                      <h4>Students placed each year</h4>
                      <p className="muted" style={{ margin: "0 0 0.75rem" }}>
                        From your placement records — how many students got placed each year out of the total batch.
                      </p>
                      {trends.length ? (
                        <div className="bar-chart">
                          {trends.map((t) => {
                            const pct = Number(t.total_students) ? Math.round((Number(t.placed) / Number(t.total_students)) * 100) : 0;
                            return (
                              <div key={t.year} className="bar-row">
                                <span className="bar-label">{t.year}</span>
                                <div className="bar-track"><div className="bar-fill bar-fill-brand" style={{ width: `${(Number(t.placed) / trendsMax) * 100}%` }} /></div>
                                <span className="bar-value">{t.placed} of {t.total_students} ({pct}%)</span>
                              </div>
                            );
                          })}
                        </div>
                      ) : <p className="muted">No yearly placement numbers added yet. You can add them from the Statistics tab.</p>}
                    </div>
                  </>
                );
              })()}
            </div>
          )}


          {studentProfile && (() => {
            const p = studentProfile.profileData || {};
            const Field = ({ label, value }) => (
              <div style={{
                padding: "0.85rem 1rem",
                borderRight: "1px solid var(--stroke, #e6e6e6)",
                borderBottom: "1px solid var(--stroke, #e6e6e6)",
                background: "#fff",
              }}>
                <p style={{ fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--muted, #777)", marginBottom: "0.3rem" }}>{label}</p>
                <p style={{ fontSize: "0.95rem", color: value ? "var(--ink, #111)" : "var(--muted, #aaa)", wordBreak: "break-word", whiteSpace: "pre-wrap", margin: 0 }}>
                  {value || "—"}
                </p>
              </div>
            );
            return (
              <div className="modal-backdrop" onClick={() => setStudentProfile(null)}>
                <div
                  className="modal-card"
                  style={{ maxWidth: "780px", maxHeight: "92vh", overflowY: "auto", padding: 0 }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="section-head" style={{ padding: "1rem 1.25rem", borderBottom: "1px solid var(--stroke, #e6e6e6)" }}>
                    <h3 style={{ margin: 0 }}>Student Profile</h3>
                    <button className="btn" onClick={() => setStudentProfile(null)}>Close</button>
                  </div>

                  <div style={{ display: "flex", gap: "1.25rem", padding: "1.25rem", borderBottom: "1px solid var(--stroke, #e6e6e6)", alignItems: "flex-start" }}>
                    {p.passport_photo ? (
                      <img
                        src={p.passport_photo}
                        alt={p.name}
                        style={{ width: 132, height: 168, objectFit: "cover", borderRadius: 8, border: "1px solid var(--stroke, #e6e6e6)" }}
                      />
                    ) : (
                      <div style={{
                        width: 132, height: 168, borderRadius: 8,
                        background: "linear-gradient(135deg, #eef2ff, #f5f3ff)",
                        display: "flex", alignItems: "center", justifyContent: "center",
                        color: "#6366f1", fontWeight: 800, fontSize: "2.6rem",
                        border: "1px solid var(--stroke, #e6e6e6)",
                      }}>
                        {(p.name || "?").trim().charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <h2 style={{ margin: "0 0 0.25rem 0" }}>{p.name || "—"}</h2>
                      <p style={{ margin: 0, color: "var(--muted, #666)" }}>{p.email}</p>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.75rem" }}>
                        {p.degree_level && <span className="pill">{p.degree_level}</span>}
                        {p.branch && <span className="pill">{p.branch}</span>}
                        {p.batch && <span className="pill">Batch {p.batch}</span>}
                        {p.cgpa != null && p.cgpa !== "" && <span className="pill">CGPA {p.cgpa}</span>}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
                    <Field label="Email" value={p.email} />
                    <Field label="Degree Level" value={p.degree_level} />
                    <Field label="Branch" value={p.branch} />
                    <Field label="Batch" value={p.batch} />
                    <Field label="CGPA" value={p.cgpa} />
                    {(studentProfile.fields || [])
                      .filter((f) => !["branch", "cgpa"].includes(f.field_key))
                      .map((f) => (
                        <Field key={f.field_key} label={f.field_label} value={p[f.field_key]} />
                      ))}
                  </div>

                  {(p.skills || p.projects) && (
                    <div style={{ padding: "1.25rem", borderTop: "1px solid var(--stroke, #e6e6e6)", display: "grid", gap: "1rem" }}>
                      {p.skills && (
                        <div>
                          <p style={{ fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--muted, #777)", marginBottom: "0.4rem" }}>Skills</p>
                          <p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{p.skills}</p>
                        </div>
                      )}
                      {p.projects && (
                        <div>
                          <p style={{ fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--muted, #777)", marginBottom: "0.4rem" }}>Projects</p>
                          <p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{p.projects}</p>
                        </div>
                      )}
                    </div>
                  )}

                  <div style={{ display: "flex", gap: "0.5rem", padding: "1rem 1.25rem", borderTop: "1px solid var(--stroke, #e6e6e6)" }}>
                    <button className="btn" onClick={() => { const sid = studentProfile.studentId; setStudentProfile(null); viewStudentResume(sid); }}>View Resume</button>
                  </div>
                </div>
              </div>
            );
          })()}

          {bulkResult && (() => {
            const created = bulkResult.created || 0;
            const failed = bulkResult.failed || 0;
            const total = bulkResult.total || 0;
            const ok = failed === 0 && created > 0;
            const headColor = ok ? "#16a34a" : (created > 0 ? "#d97706" : "#dc2626");
            const icon = ok ? "✓" : (created > 0 ? "!" : "✕");
            const headline = ok
              ? "Upload successful"
              : created > 0
                ? "Upload completed with some errors"
                : "Upload failed";
            return (
              <div
                className="modal-backdrop"
                onClick={() => setBulkResult(null)}
                style={{
                  position: "fixed", inset: 0, background: "rgba(15, 23, 42, 0.55)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  zIndex: 1000, padding: "1rem",
                }}
              >
                <div
                  className="modal-card"
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    background: "#fff", borderRadius: 14, maxWidth: 540, width: "100%",
                    maxHeight: "85vh", overflowY: "auto", padding: 0,
                    boxShadow: "0 25px 60px rgba(0,0,0,0.25)",
                  }}
                >
                  <div style={{ padding: "1.5rem 1.75rem 0.5rem", textAlign: "center" }}>
                    <div style={{
                      width: 56, height: 56, borderRadius: "50%", margin: "0 auto 0.75rem",
                      background: `${headColor}1a`, color: headColor,
                      display: "flex", alignItems: "center", justifyContent: "center",
                      fontSize: "1.8rem", fontWeight: 800,
                    }}>{icon}</div>
                    <h2 style={{ margin: 0, color: headColor }}>{headline}</h2>
                    <p style={{ color: "#475569", marginTop: "0.5rem" }}>
                      <strong>{created}</strong> of <strong>{total}</strong> student{total === 1 ? "" : "s"} added
                      {failed > 0 && <> · <span style={{ color: "#dc2626" }}>{failed} failed</span></>}
                    </p>
                  </div>

                  {failed > 0 && (
                    <div style={{ padding: "0.5rem 1.75rem 0", maxHeight: 280, overflowY: "auto" }}>
                      <p style={{ fontSize: "0.78rem", textTransform: "uppercase", letterSpacing: "0.07em", color: "#64748b", margin: "0 0 0.4rem" }}>Errors</p>
                      <ul style={{ margin: 0, paddingLeft: "1.1rem", color: "#475569", fontSize: "0.9rem", lineHeight: 1.5 }}>
                        {(bulkResult.errors || []).map((e, idx) => (
                          <li key={idx}>
                            <strong>Row {e.row}</strong>
                            {e.email ? <> ({e.email})</> : null}: {e.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div style={{ display: "flex", justifyContent: "center", padding: "1.25rem 1.75rem 1.5rem" }}>
                    <button className="btn btn-main" onClick={() => setBulkResult(null)}>OK</button>
                  </div>
                </div>
              </div>
            );
          })()}

          {studentResume && (
            <div className="modal-backdrop" onClick={() => setStudentResume(null)}>
              <div
                className="modal-card"
                style={{ maxWidth: "720px", maxHeight: "88vh", overflowY: "auto" }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="section-head">
                  <h3>{studentResume.profileData?.name || "Student"}&apos;s Resume</h3>
                  <button className="btn" onClick={() => setStudentResume(null)}>Close</button>
                </div>
                <ResumeView fields={studentResume.fields} profileData={studentResume.profileData} />
              </div>
            </div>
          )}

        </section>
      </div>
    </div>
  );
}
