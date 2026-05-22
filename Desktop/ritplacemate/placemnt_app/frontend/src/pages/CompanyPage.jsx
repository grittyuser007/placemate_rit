import { useEffect, useState } from "react";
import { apiFetch } from "../api";
import EmptyState from "../components/EmptyState";
import Sidebar from "../components/Sidebar";

export default function CompanyPage({ token, user, onLogout, onUserUpdate }) {
  const companyMenus = ["Profile", "Request Recruitment", "Interview Analysis", "Interview Feedback", "Results"];
  const [activeMenu, setActiveMenu] = useState("Profile");
  const [companyFeedback, setCompanyFeedback] = useState([]);
  const [companyResults, setCompanyResults] = useState([]);
  const [companyJobs, setCompanyJobs] = useState([]);
  const [selectedJobId, setSelectedJobId] = useState(0);
  const [jobApplications, setJobApplications] = useState([]);
  const [selectedApplicantId, setSelectedApplicantId] = useState(0);
  const [profile, setProfile] = useState({
    name: user.name || "",
    email: user.email || "",
    role: user.role || "company",
    company_name: "",
    description: "",
  });
  const [editMode, setEditMode] = useState(false);
  const [profileForm, setProfileForm] = useState({
    name: user.name || "",
    companyName: "",
    description: "",
  });
  const [toast, setToast] = useState("");
  const [feedbackForm, setFeedbackForm] = useState({
    jobId: "",
    applicationId: "",
    content: "",
  });
  const [statusForm, setStatusForm] = useState({
    jobId: "",
    applicationId: "",
    status: "shortlisted",
  });
  const [selectedJobApplications, setSelectedJobApplications] = useState([]);
  const [selectedFeedbackApplications, setSelectedFeedbackApplications] = useState([]);

  // Interview Analysis tab state
  const [iaJobId, setIaJobId] = useState("");
  const [iaApplications, setIaApplications] = useState([]);
  const [iaApplicantId, setIaApplicantId] = useState("");

  // Request Recruitment tab — company submits a job for placement dept approval.
  const BRANCH_OPTIONS = [
    "CSE", "AIML", "CS-AIML", "Cyber Security", "ML", "ISE/IT", "IT",
    "ECE", "EEE", "Data Science", "Mechanical", "Civil", "MBA", "MCA",
  ];
  const [recruitForm, setRecruitForm] = useState({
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
    jdDoc: "",
    jdDocName: "",
  });
  const [recruitSubmitting, setRecruitSubmitting] = useState(false);

  async function submitRecruitmentRequest(e) {
    e.preventDefault();
    if (!recruitForm.title.trim() || !recruitForm.description.trim()) {
      setToast("Title and description are required.");
      return;
    }
    setRecruitSubmitting(true);
    try {
      const res = await apiFetch("/company/jobs", {
        token,
        method: "POST",
        body: {
          title: recruitForm.title.trim(),
          description: recruitForm.description.trim(),
          location: recruitForm.location.trim(),
          minCgpa: recruitForm.minCgpa === "" ? 0 : Number(recruitForm.minCgpa),
          ctcLpa: recruitForm.ctcLpa === "" ? 0 : Number(recruitForm.ctcLpa),
          eligibleBranches: recruitForm.eligibleBranches.trim(),
          requiredSkills: recruitForm.requiredSkills.trim(),
          internshipStipend: recruitForm.internshipStipend === "" ? null : Number(recruitForm.internshipStipend),
          degreeLevel: recruitForm.degreeLevel || "",
          eligibleBatches: recruitForm.eligibleBatches.trim(),
          jdDoc: recruitForm.jdDoc || "",
          jdDocName: recruitForm.jdDocName || "",
        },
      });
      setToast(res?.message || "Recruitment request submitted.");
      setRecruitForm({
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
        jdDoc: "",
        jdDocName: "",
      });
      loadData();
    } catch (err) {
      setToast(err.message || "Unable to submit request.");
    } finally {
      setRecruitSubmitting(false);
    }
  }

  async function resubmitRecruitmentRequest(jobId) {
    try {
      const res = await apiFetch(`/company/jobs/${jobId}/resubmit`, {
        token,
        method: "PUT",
      });
      setToast(res?.message || "Job request re-submitted.");
      loadData();
    } catch (err) {
      setToast(err.message || "Unable to re-submit job request.");
    }
  }

  async function loadData() {
    try {
      const [profileRow, feedbackRows, resultRows, jobsRows] = await Promise.all([
        apiFetch("/company/profile", { token }),
        apiFetch("/company/feedback", { token }),
        apiFetch("/company/results", { token }),
        apiFetch("/company/jobs", { token }),
      ]);
      setProfile(profileRow || {});
      setProfileForm({
        name: profileRow?.name || "",
        companyName: profileRow?.company_name || "",
        description: profileRow?.description || "",
      });
      setCompanyFeedback(feedbackRows || []);
      setCompanyResults(resultRows || []);
      setCompanyJobs(jobsRows || []);
      setFeedbackForm((prev) => ({
        ...prev,
        jobId: prev.jobId || (jobsRows?.[0]?.id ? String(jobsRows[0].id) : ""),
      }));
      setStatusForm((prev) => ({
        ...prev,
        jobId: prev.jobId || (jobsRows?.[0]?.id ? String(jobsRows[0].id) : ""),
      }));
    } catch (e) {
      setToast(e.message);
    }
  }

  async function loadJobApplications(jobId) {
    try {
      const rows = await apiFetch(`/company/jobs/${jobId}/applications`, { token });
      setSelectedJobId(jobId);
      setJobApplications(rows || []);
      setSelectedApplicantId(0);
    } catch (e) {
      setToast(e.message);
    }
  }

  async function loadApplicationsForStatusJob(jobId) {
    if (!jobId) {
      setSelectedJobApplications([]);
      setStatusForm((prev) => ({ ...prev, applicationId: "" }));
      return;
    }

    try {
      const rows = await apiFetch(`/company/jobs/${jobId}/applications`, { token });
      setSelectedJobApplications(rows || []);
      setStatusForm((prev) => ({
        ...prev,
        applicationId: prev.applicationId || (rows?.[0]?.id ? String(rows[0].id) : ""),
      }));
    } catch (e) {
      setToast(e.message);
    }
  }

  async function loadApplicationsForFeedbackJob(jobId) {
    if (!jobId) {
      setSelectedFeedbackApplications([]);
      setFeedbackForm((prev) => ({ ...prev, applicationId: "" }));
      return;
    }

    try {
      const rows = await apiFetch(`/company/jobs/${jobId}/applications`, { token });
      setSelectedFeedbackApplications(rows || []);
      setFeedbackForm((prev) => ({
        ...prev,
        applicationId: prev.applicationId || (rows?.[0]?.id ? String(rows[0].id) : ""),
      }));
    } catch (e) {
      setToast(e.message);
    }
  }

  async function updateApplicationStatus(e) {
    e.preventDefault();
    if (!statusForm.jobId || !statusForm.applicationId) {
      setToast("Select a job and an application first");
      return;
    }

    try {
      const res = await apiFetch(`/company/applications/${statusForm.applicationId}/status`, {
        token,
        method: "PUT",
        body: { status: statusForm.status },
      });
      // Band-limit policy block (200 + blocked:true). Surface the reason and
      // skip the "status updated" toast / refetch — the change did not go through.
      if (res?.blocked) {
        setToast(res.reason || "This student cannot be selected for this role right now.");
        return;
      }
      setToast("Application status updated");
      await Promise.all([
        loadApplicationsForStatusJob(statusForm.jobId),
        loadJobApplications(Number(statusForm.jobId)),
      ]);
    } catch (e) {
      setToast(e.message);
    }
  }

  async function saveProfile(e) {
    e.preventDefault();
    try {
      const updated = await apiFetch("/company/profile", {
        token,
        method: "PUT",
        body: {
          name: profileForm.name,
          companyName: profileForm.companyName,
          description: profileForm.description,
        },
      });
      setProfile(updated);
      setEditMode(false);
      setToast("Company profile updated");
      if (onUserUpdate) {
        onUserUpdate({ name: updated.name });
      }
    } catch (e2) {
      setToast(e2.message);
    }
  }

  async function submitInterviewFeedback(e) {
    e.preventDefault();
    if (!feedbackForm.jobId || !feedbackForm.applicationId) {
      setToast("Select job and student first");
      return;
    }

    try {
      await apiFetch("/company/feedback", {
        token,
        method: "POST",
        body: {
          applicationId: Number(feedbackForm.applicationId),
          content: feedbackForm.content,
        },
      });
      setFeedbackForm({
        jobId: feedbackForm.jobId,
        applicationId: "",
        content: "",
      });
      setToast("Interview feedback posted");
      loadData();
    } catch (e2) {
      setToast(e2.message);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    if (!statusForm.jobId) return;
    loadApplicationsForStatusJob(statusForm.jobId);
  }, [statusForm.jobId]);

  useEffect(() => {
    if (!feedbackForm.jobId) return;
    loadApplicationsForFeedbackJob(feedbackForm.jobId);
  }, [feedbackForm.jobId]);

  useEffect(() => {
    if (!iaJobId) {
      setIaApplications([]);
      setIaApplicantId("");
      return;
    }
    apiFetch(`/company/jobs/${iaJobId}/applications`, { token })
      .then((rows) => { setIaApplications(rows || []); setIaApplicantId(""); })
      .catch((e) => setToast(e.message));
  }, [iaJobId]);

  return (
    <div className="app-bg">
      <div className="page-grid">
        <Sidebar label="Company Panel" user={user} onLogout={onLogout}>
          {companyMenus.map((menu) => (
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
          <h3>Company Dashboard</h3>

          {activeMenu === "Profile" && (
            <div className="card stack">
              <div className="section-head">
                <h4>Company Profile</h4>
                {!editMode && (
                  <button className="btn" onClick={() => setEditMode(true)}>Edit Profile</button>
                )}
              </div>

              {!editMode && (
                <>
                  <p><b>Contact Name:</b> {profile.name || user.name}</p>
                  <p><b>Company Name:</b> {profile.company_name || "Not set"}</p>
                  <p><b>Description:</b> {profile.description || "Not set"}</p>
                  <p><b>Email:</b> {profile.email || user.email}</p>
                  <p><b>Role:</b> {profile.role || user.role}</p>
                </>
              )}

              {editMode && (
                <form className="stack" onSubmit={saveProfile}>
                  <label>
                    Contact Name
                    <input
                      value={profileForm.name}
                      onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })}
                      required
                    />
                  </label>
                  <label>
                    Company Name
                    <input
                      value={profileForm.companyName}
                      onChange={(e) => setProfileForm({ ...profileForm, companyName: e.target.value })}
                      required
                    />
                  </label>
                  <label>
                    Description
                    <textarea
                      value={profileForm.description}
                      onChange={(e) => setProfileForm({ ...profileForm, description: e.target.value })}
                    />
                  </label>
                  <div style={{ display: "flex", gap: "0.5rem" }}>
                    <button className="btn btn-main">Save</button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setEditMode(false);
                        setProfileForm({
                          name: profile.name || "",
                          companyName: profile.company_name || "",
                          description: profile.description || "",
                        });
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {activeMenu === "Request Recruitment" && (
            <div className="stack">
              <div className="card stack">
                <h4>Request Campus Recruitment</h4>
                <p className="sub">
                  Submit a recruitment request for placement department review.
                  Once approved, your job becomes visible to eligible students automatically.
                </p>
                <form className="stack" onSubmit={submitRecruitmentRequest}>
                  <label>
                    Job Title *
                    <input
                      value={recruitForm.title}
                      onChange={(e) => setRecruitForm({ ...recruitForm, title: e.target.value })}
                      required
                    />
                  </label>
                  <label>
                    Job Description *
                    <textarea
                      rows={4}
                      value={recruitForm.description}
                      onChange={(e) => setRecruitForm({ ...recruitForm, description: e.target.value })}
                      required
                    />
                  </label>
                  <label>
                    Location
                    <input
                      value={recruitForm.location}
                      onChange={(e) => setRecruitForm({ ...recruitForm, location: e.target.value })}
                      placeholder="e.g. Bengaluru, Karnataka"
                    />
                  </label>
                  <div className="grid-2">
                    <label>
                      Min CGPA
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="10"
                        value={recruitForm.minCgpa}
                        onChange={(e) => setRecruitForm({ ...recruitForm, minCgpa: e.target.value })}
                      />
                    </label>
                    <label>
                      CTC Offered (LPA) *
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={recruitForm.ctcLpa}
                        onChange={(e) => setRecruitForm({ ...recruitForm, ctcLpa: e.target.value })}
                        placeholder="e.g. 12"
                        required
                      />
                    </label>
                  </div>
                  <div className="grid-2">
                    <label>
                      Degree Level
                      <select
                        value={recruitForm.degreeLevel}
                        onChange={(e) => setRecruitForm({ ...recruitForm, degreeLevel: e.target.value })}
                      >
                        <option value="">Any (UG + PG)</option>
                        <option value="UG">UG only</option>
                        <option value="PG">PG only</option>
                      </select>
                    </label>
                    <label>
                      Internship Stipend (₹/month)
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={recruitForm.internshipStipend}
                        onChange={(e) => setRecruitForm({ ...recruitForm, internshipStipend: e.target.value })}
                        placeholder="optional"
                      />
                    </label>
                  </div>
                  <label>
                    Eligible Batches (comma separated, e.g. 2025,2026)
                    <input
                      value={recruitForm.eligibleBatches}
                      onChange={(e) => setRecruitForm({ ...recruitForm, eligibleBatches: e.target.value })}
                      placeholder="2025, 2026"
                    />
                  </label>
                  <label>
                    Eligible Branches
                    <div className="input-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
                      {BRANCH_OPTIONS.map((opt) => {
                        const selected = recruitForm.eligibleBranches.split(",").map((s) => s.trim()).filter(Boolean);
                        const isOn = selected.includes(opt);
                        return (
                          <label key={opt} style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontWeight: 500 }}>
                            <input
                              type="checkbox"
                              style={{ width: "auto" }}
                              checked={isOn}
                              onChange={() => {
                                const next = isOn ? selected.filter((b) => b !== opt) : [...selected, opt];
                                setRecruitForm({ ...recruitForm, eligibleBranches: next.join(",") });
                              }}
                            />
                            {opt}
                          </label>
                        );
                      })}
                    </div>
                    <p className="sub">Leave all unchecked = all branches eligible.</p>
                  </label>
                  <label>
                    Required Skills (comma separated)
                    <input
                      value={recruitForm.requiredSkills}
                      onChange={(e) => setRecruitForm({ ...recruitForm, requiredSkills: e.target.value })}
                      placeholder="React, Node.js, SQL"
                    />
                  </label>
                  <label>
                    Job Description Document (attach instead of typing)
                    <input
                      type="file"
                      accept=".pdf,.doc,.docx,.txt,application/pdf"
                      onChange={(e) => {
                        const f = e.target.files && e.target.files[0];
                        if (!f) {
                          setRecruitForm({ ...recruitForm, jdDoc: "", jdDocName: "" });
                          return;
                        }
                        if (f.size > 10 * 1024 * 1024) {
                          setToast("File too large (max 10 MB).");
                          return;
                        }
                        const reader = new FileReader();
                        reader.onload = () => {
                          setRecruitForm({ ...recruitForm, jdDoc: String(reader.result || ""), jdDocName: f.name });
                        };
                        reader.readAsDataURL(f);
                      }}
                    />
                    {recruitForm.jdDocName && <p className="sub">Attached: {recruitForm.jdDocName}</p>}
                  </label>
                  <button className="btn btn-main" disabled={recruitSubmitting}>
                    {recruitSubmitting ? "Submitting…" : "Submit for Approval"}
                  </button>
                </form>
              </div>

              <div className="card stack">
                <h4>My Recruitment Requests</h4>
                {!companyJobs.length && <p className="sub">No requests submitted yet.</p>}
                {companyJobs.length > 0 && (
                  <div className="excel-wrap">
                    <table className="excel-table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Title</th>
                          <th>Location</th>
                          <th>CTC (LPA)</th>
                          <th>Status</th>
                          <th>Notes</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {companyJobs.map((j, i) => (
                          <tr
                            key={j.id}
                            className={String(j.status || "").toLowerCase() === "rejected" ? "job-row-rejected" : ""}
                          >
                            <td className="cell-num">{i + 1}</td>
                            <td>{j.title}</td>
                            <td>{j.location || <span className="cell-empty">—</span>}</td>
                            <td className="cell-center">
                              {j.ctc_lpa == null || Number(j.ctc_lpa) === 0
                                ? <span className="cell-empty">—</span>
                                : `${Number(j.ctc_lpa)}`}
                            </td>
                            <td className="cell-center">
                              <span className={`pill pill-${String(j.status || "approved").toLowerCase()}`}>
                                {j.status || "approved"}
                              </span>
                            </td>
                            <td>{j.approval_notes || <span className="cell-empty">—</span>}</td>
                            <td>
                              {String(j.status || "").toLowerCase() === "rejected" ? (
                                <button className="btn btn-sm" onClick={() => resubmitRecruitmentRequest(j.id)}>
                                  Change Status
                                </button>
                              ) : (
                                <span className="cell-empty">—</span>
                              )}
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

          {activeMenu === "Interview Analysis" && (
            <div className="stack">
              <div>
                <h3>Interview Analysis</h3>
                <p className="sub">Select a job, then a student to view their full AI interview analysis.</p>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "0.5rem" }}>
                <button
                  className="btn btn-outline"
                  onClick={() => {
                    if (!iaJobId) return;
                    apiFetch(`/company/jobs/${iaJobId}/applications`, { token })
                      .then((rows) => { setIaApplications(rows || []); setIaApplicantId(""); })
                      .catch((e) => setToast(e.message));
                  }}
                  disabled={!iaJobId}
                >
                  ↻ Refresh
                </button>
              </div>
              <div className="grid-2">
                <label>
                  Select Job
                  <select
                    value={iaJobId}
                    onChange={(e) => setIaJobId(e.target.value)}
                  >
                    <option value="">— Choose a job —</option>
                    {companyJobs.map((j) => (
                      <option key={j.id} value={j.id}>{j.title}</option>
                    ))}
                  </select>
                </label>

                <label>
                  Select Student
                  <select
                    value={iaApplicantId}
                    onChange={(e) => setIaApplicantId(e.target.value)}
                    disabled={!iaJobId || !iaApplications.length}
                  >
                    <option value="">— Choose a student —</option>
                    {iaApplications.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.branch || ""}) · {a.interview_recommendation ? `⭐ ${a.interview_recommendation}` : "No analysis yet"}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {!iaJobId && <EmptyState title="No job selected" subtitle="Pick one of your company jobs above to view applicant analyses." />}
              {iaJobId && iaApplications.length === 0 && <EmptyState title="No applicants" subtitle="No students have applied to this job yet." />}

              {iaApplicantId && (() => {
                const a = iaApplications.find((x) => String(x.id) === String(iaApplicantId));
                if (!a) return null;
                const raw = a.interview_analysis_json;
                const analysis = raw && typeof raw === "object" ? raw : null;
                const rec = a.interview_recommendation || analysis?.recommendation || "";
                const recColor = rec === "hire" ? "#16a34a" : rec === "reject" ? "#dc2626" : "#d97706";

                const scoreItems = [
                  { label: "Technical Depth", val: analysis?.technicalDepthScore },
                  { label: "Communication", val: analysis?.communicationScore },
                  { label: "Problem Solving", val: analysis?.problemSolvingScore },
                  { label: "Role Fit", val: analysis?.roleFitScore },
                ];

                return (
                  <div className="card stack" style={{ gap: "1rem" }}>
                    {/* Header */}
                    <div className="card-top">
                      <div>
                        <h3 style={{ marginBottom: "0.15rem" }}>{a.name}</h3>
                        <p className="sub">{a.email} · {a.branch} · CGPA {a.cgpa}</p>
                      </div>
                      <span
                        className="pill"
                        style={{ background: recColor, color: "#fff", fontSize: "0.85rem", padding: "0.3rem 0.8rem", textTransform: "capitalize" }}
                      >
                        {rec || "Pending"}
                      </span>
                    </div>

                    {/* Student quick info */}
                    <div className="grid-2" style={{ gap: "0.5rem" }}>
                      <div className="metric-card">
                        <p>Application Status</p>
                        <h4 style={{ textTransform: "capitalize" }}>{a.status}</h4>
                      </div>
                      <div className="metric-card">
                        <p>Match Score</p>
                        <h4>{a.match_percentage ?? "—"}%</h4>
                      </div>
                    </div>

                    {!analysis ? (
                      <div className="card" style={{ textAlign: "center", padding: "1.5rem", background: "var(--card-muted, #f9fafb)" }}>
                        <p style={{ fontWeight: 600 }}>AI Interview Analysis Not Available</p>
                        <p className="sub">Analysis is generated after the student completes the interview room.</p>
                      </div>
                    ) : (
                      <>
                        {/* Summary */}
                        <div>
                          <p style={{ fontWeight: 600, marginBottom: "0.3rem" }}>Summary</p>
                          <p style={{ lineHeight: 1.6 }}>{a.interview_summary || analysis.summary || "No summary available."}</p>
                        </div>

                        {/* Score grid */}
                        <div>
                          <p style={{ fontWeight: 600, marginBottom: "0.5rem" }}>Scores (out of 10)</p>
                          <div className="metric-grid" style={{ gridTemplateColumns: "repeat(4, 1fr)" }}>
                            {scoreItems.map((s) => (
                              <div key={s.label} className="metric-card">
                                <p>{s.label}</p>
                                <h3 style={{ color: (s.val ?? 0) >= 7 ? "#16a34a" : (s.val ?? 0) >= 5 ? "#d97706" : "#dc2626" }}>
                                  {s.val ?? "—"}
                                </h3>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Strengths & Concerns */}
                        <div className="grid-2" style={{ gap: "0.75rem" }}>
                          {(analysis.strengths || []).length > 0 && (
                            <div className="card" style={{ borderLeft: "3px solid #16a34a" }}>
                              <p style={{ fontWeight: 600, marginBottom: "0.4rem", color: "#16a34a" }}>Strengths</p>
                              <ul style={{ paddingLeft: "1.1rem", margin: 0 }}>
                                {(analysis.strengths || []).map((s, i) => <li key={i} style={{ marginBottom: "0.25rem" }}>{s}</li>)}
                              </ul>
                            </div>
                          )}
                          {(analysis.concerns || []).length > 0 && (
                            <div className="card" style={{ borderLeft: "3px solid #dc2626" }}>
                              <p style={{ fontWeight: 600, marginBottom: "0.4rem", color: "#dc2626" }}>Concerns</p>
                              <ul style={{ paddingLeft: "1.1rem", margin: 0 }}>
                                {(analysis.concerns || []).map((c, i) => <li key={i} style={{ marginBottom: "0.25rem" }}>{c}</li>)}
                              </ul>
                            </div>
                          )}
                        </div>

                        {/* Next Round Focus */}
                        {(analysis.nextRoundFocus || []).length > 0 && (
                          <div>
                            <p style={{ fontWeight: 600, marginBottom: "0.4rem" }}>Next Round Focus</p>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
                              {(analysis.nextRoundFocus || []).map((f, i) => (
                                <span key={i} className="pill" style={{ background: "#ede9fe", color: "#6d28d9" }}>{f}</span>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Skills info */}
                        <div className="grid-2" style={{ gap: "0.5rem" }}>
                          <div>
                            <p style={{ fontWeight: 600, marginBottom: "0.25rem" }}>Skills</p>
                            <p className="sub">{a.skills || "Not provided"}</p>
                          </div>
                          <div>
                            <p style={{ fontWeight: 600, marginBottom: "0.25rem" }}>Projects</p>
                            <p className="sub">{a.projects || "Not provided"}</p>
                          </div>
                        </div>

                        {a.skill_gap && (
                          <p><b>Skill Gap:</b> <span className="sub">{a.skill_gap}</span></p>
                        )}

                        <p className="sub" style={{ fontSize: "0.78rem" }}>
                          Analysis completed: {a.interview_completed_at ? new Date(a.interview_completed_at).toLocaleString() : "N/A"}
                        </p>
                      </>
                    )}
                  </div>
                );
              })()}
            </div>
          )}

          {activeMenu === "Interview Feedback" && (
            <div className="stack">
              <form className="card stack" onSubmit={submitInterviewFeedback}>
                <h4>Post Interview Feedback</h4>
                <div className="grid-2">
                  <label>
                    Select Job
                    <select
                      value={feedbackForm.jobId}
                      onChange={(e) =>
                        setFeedbackForm({
                          ...feedbackForm,
                          jobId: e.target.value,
                          applicationId: "",
                        })
                      }
                    >
                      <option value="">Select a job</option>
                      {companyJobs.map((j) => (
                        <option key={j.id} value={j.id}>{j.title}</option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Select Student
                    <select
                      value={feedbackForm.applicationId}
                      onChange={(e) => setFeedbackForm({ ...feedbackForm, applicationId: e.target.value })}
                      disabled={!feedbackForm.jobId || !selectedFeedbackApplications.length}
                    >
                      <option value="">Select a student</option>
                      {selectedFeedbackApplications.map((a) => (
                        <option key={a.id} value={a.id}>{a.name} ({a.email})</option>
                      ))}
                    </select>
                  </label>
                </div>
                <textarea
                  placeholder="Share interview performance feedback"
                  value={feedbackForm.content}
                  onChange={(e) => setFeedbackForm({ ...feedbackForm, content: e.target.value })}
                  required
                />
                <button className="btn btn-main" disabled={!feedbackForm.jobId || !feedbackForm.applicationId}>
                  Publish Feedback
                </button>
              </form>

              {!companyFeedback.length && <EmptyState title="No feedback posted yet" subtitle="Your interview feedback updates will appear here." />}
              {companyFeedback.map((f) => (
                <article className="card" key={f.id}>
                  <div className="card-top">
                    <h4>{f.student_name}</h4>
                  </div>
                  <p>{f.content}</p>
                </article>
              ))}
            </div>
          )}

          {activeMenu === "Results" && (
            <div className="stack">
              <form className="card stack" onSubmit={updateApplicationStatus}>
                <h4>Update Job Application Status</h4>
                <div className="grid-2">
                  <label>
                    Select Job
                    <select
                      value={statusForm.jobId}
                      onChange={(e) =>
                        setStatusForm({
                          ...statusForm,
                          jobId: e.target.value,
                          applicationId: "",
                        })
                      }
                    >
                      <option value="">Select a job</option>
                      {companyJobs.map((j) => (
                        <option key={j.id} value={j.id}>{j.title}</option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Select Application
                    <select
                      value={statusForm.applicationId}
                      onChange={(e) => setStatusForm({ ...statusForm, applicationId: e.target.value })}
                      disabled={!statusForm.jobId || !selectedJobApplications.length}
                    >
                      <option value="">Select an application</option>
                      {selectedJobApplications.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.email}) - Current: {a.status}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label>
                  New Status
                  <select
                    value={statusForm.status}
                    onChange={(e) => setStatusForm({ ...statusForm, status: e.target.value })}
                  >
                    <option value="shortlisted">Shortlisted</option>
                    <option value="interview">Interview</option>
                    <option value="selected">Selected</option>
                    <option value="rejected">Rejected</option>
                    <option value="hold">Hold</option>
                    <option value="applied">Applied</option>
                  </select>
                </label>

                <button className="btn btn-main" disabled={!statusForm.jobId || !statusForm.applicationId}>
                  Update Status
                </button>
              </form>

              <div className="card stack">
                <h4>Your Company Jobs</h4>
                {!companyJobs.length && (
                  <EmptyState
                    title="No jobs mapped to your company"
                    subtitle="Placement team will post jobs and map them to your company."
                  />
                )}
                {!!companyJobs.length && (
                  <div className="excel-wrap">
                    <table className="excel-table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Title</th>
                          <th>Location</th>
                          <th>Min CGPA</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {companyJobs.map((j, idx) => (
                          <tr key={j.id}>
                            <td className="cell-num">{idx + 1}</td>
                            <td><b>{j.title}</b></td>
                            <td>{j.location || <span className="cell-empty">—</span>}</td>
                            <td className="cell-center">{j.min_cgpa}</td>
                            <td>
                              <button className="btn btn-sm" onClick={() => loadJobApplications(j.id)}>
                                View Applications
                              </button>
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
                  <h4>Applications for Job ID {selectedJobId}</h4>
                  {!jobApplications.length && (
                    <EmptyState
                      title="No applications yet"
                      subtitle="Student applications for this job will appear here."
                    />
                  )}
                  {!!jobApplications.length && (
                    <div className="stack">
                      <div className="card stack">
                        <h4>Student Applications</h4>
                        {jobApplications.map((a) => (
                          <button
                            key={a.id}
                            className={selectedApplicantId === a.id ? "btn btn-main" : "btn"}
                            onClick={() => setSelectedApplicantId(a.id)}
                            style={{ justifyContent: "space-between" }}
                          >
                            <span>{a.name}</span>
                            <span>{a.status}</span>
                          </button>
                        ))}
                      </div>

                      {selectedApplicantId > 0 && (
                        (() => {
                          const a = jobApplications.find((x) => x.id === selectedApplicantId);
                          if (!a) return null;
                          const analysis = a.interview_analysis_json && typeof a.interview_analysis_json === "object"
                            ? a.interview_analysis_json
                            : null;
                          return (
                            <article className="card">
                              <div className="card-top">
                                <h4>{a.name}</h4>
                                <span className="pill">CGPA {a.cgpa}</span>
                              </div>
                              <p>{a.email} · {a.branch}</p>
                              <p>Status: <b>{a.status}</b></p>
                              <p>Skills: {a.skills || "Not available"}</p>
                              <p>Projects: {a.projects || "Not available"}</p>
                              <p>Match: {a.match_percentage}% · Gap: {a.skill_gap || "None"}</p>

                              {analysis ? (
                                <div className="stack" style={{ marginTop: "0.75rem" }}>
                                  <h4>AI Interview Analysis</h4>
                                  <p><b>Recommendation:</b> {a.interview_recommendation || analysis.recommendation || "review"}</p>
                                  <p><b>Summary:</b> {a.interview_summary || analysis.summary || "No summary"}</p>
                                  <p>
                                    <b>Scores:</b>
                                    {` Technical ${analysis.technicalDepthScore ?? 0}/10 · Communication ${analysis.communicationScore ?? 0}/10 · Problem Solving ${analysis.problemSolvingScore ?? 0}/10 · Role Fit ${analysis.roleFitScore ?? 0}/10`}
                                  </p>
                                  {!!(analysis.strengths || []).length && (
                                    <p><b>Strengths:</b> {(analysis.strengths || []).join(", ")}</p>
                                  )}
                                  {!!(analysis.concerns || []).length && (
                                    <p><b>Concerns:</b> {(analysis.concerns || []).join(", ")}</p>
                                  )}
                                  {!!(analysis.nextRoundFocus || []).length && (
                                    <p><b>Next Round Focus:</b> {(analysis.nextRoundFocus || []).join(", ")}</p>
                                  )}
                                  <p><b>Completed At:</b> {a.interview_completed_at ? new Date(a.interview_completed_at).toLocaleString() : "N/A"}</p>
                                </div>
                              ) : (
                                <p style={{ marginTop: "0.75rem" }}><b>AI Interview Analysis:</b> Not available yet (shown after student completes interview).</p>
                              )}
                            </article>
                          );
                        })()
                      )}
                    </div>
                  )}
                </div>
              )}

              {!companyResults.length && <EmptyState title="No result announcements yet" subtitle="Published results and shortlists will show here." />}
              {companyResults.map((r) => (
                <article className="card" key={r.id}>
                  <div className="card-top">
                    <h4>{r.title}</h4>
                    <span className="pill">{r.type}</span>
                  </div>
                  <p>{r.content}</p>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
