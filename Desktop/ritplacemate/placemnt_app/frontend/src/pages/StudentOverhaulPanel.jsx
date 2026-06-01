import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "../api";
import Sidebar from "../components/Sidebar";

const TABS = ["Jobs", "Applications", "Profile"];

export default function StudentOverhaulPanel({ token, user, onLogout }) {
  const [active, setActive] = useState("Jobs");

  return (
    <div className="app-bg">
      <div className="page-grid">
        <Sidebar label="Student Panel" user={user} onLogout={onLogout}>
          {TABS.map((t) => (
            <button
              key={t}
              className={active === t ? "tab active" : "tab"}
              onClick={() => setActive(t)}
            >
              {t}
            </button>
          ))}
        </Sidebar>

        <section className="content panel">
          {active === "Jobs" && <JobsTab token={token} />}
          {active === "Applications" && <ApplicationsTab token={token} />}
          {active === "Profile" && <ProfileTab token={token} />}
        </section>
      </div>
    </div>
  );
}

function JobsTab({ token }) {
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [openJob, setOpenJob] = useState(null);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch("/student/jobs-v2", { token });
      setJobs(data || []);
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  if (loading) return <p className="sub">Loading jobs…</p>;
  if (error) return <p className="error">{error}</p>;

  return (
    <div className="stack" style={{ gap: "1rem" }}>
      <div className="section-head">
        <h2 style={{ margin: 0 }}>Open Roles</h2>
        <p className="sub" style={{ margin: 0 }}>{jobs.length} published</p>
      </div>

      {jobs.length === 0 ? (
        <div className="card"><p className="sub" style={{ margin: 0 }}>No published jobs right now.</p></div>
      ) : (
        jobs.map((j) => (
          <article key={j.id} className="card">
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
              <div style={{ flex: 1 }}>
                <h3 style={{ margin: 0 }}>{j.title}</h3>
                <p className="sub" style={{ margin: "0.25rem 0" }}>
                  <span className="job-company-chip">{j.company_name}</span>
                  <span style={{ marginLeft: 8 }}>{j.location || "—"} · {j.ctc_lpa ? `${j.ctc_lpa} LPA` : "—"}</span>
                </p>
                <div className="job-chip-row" style={{ marginTop: 6 }}>
                  <span className="job-chip job-chip-soft">{j.apply_mode === "external" ? "External" : "In-app"}</span>
                  {j.stage_status && (
                    <span className="job-chip">{j.stage_status} · stage {j.current_stage_order}</span>
                  )}
                </div>
                <p style={{ marginTop: 10, color: "var(--ink-2)" }}>
                  {(j.description || "").slice(0, 220)}{(j.description || "").length > 220 ? "…" : ""}
                </p>
              </div>
              <button className="btn btn-main" onClick={() => setOpenJob(j)}>
                {j.stage_status ? "View" : "Apply"}
              </button>
            </div>
          </article>
        ))
      )}

      {openJob && (
        <ApplyModal job={openJob} token={token} onClose={() => { setOpenJob(null); load(); }} />
      )}
    </div>
  );
}

function ApplyModal({ job, token, onClose }) {
  const [extra, setExtra] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState("");

  const stages = Array.isArray(job.stages) ? job.stages : [];
  const extraFields = Array.isArray(job.extra_fields) ? job.extra_fields : [];

  async function handleApply() {
    setSubmitting(true); setMsg("");
    try {
      await apiFetch(`/student/jobs/${job.id}/apply`, {
        token, method: "POST", body: { extraFields: extra },
      });
      setMsg("Application submitted.");
      setTimeout(onClose, 800);
    } catch (e) { setMsg(e.message); }
    finally { setSubmitting(false); }
  }

  async function handleExternalClick() {
    try {
      await apiFetch(`/student/jobs/${job.id}/external-click`, { token, method: "POST" });
      if (job.external_url) window.open(job.external_url, "_blank");
    } catch (e) { setMsg(e.message); }
  }

  async function handleConfirm() {
    setSubmitting(true);
    try {
      await apiFetch(`/student/jobs/${job.id}/confirm-applied`, { token, method: "POST" });
      setMsg("Marked applied.");
      setTimeout(onClose, 800);
    } catch (e) { setMsg(e.message); }
    finally { setSubmitting(false); }
  }

  return (
    <div className="modal-backdrop" onClick={onClose} style={modalBackdrop}>
      <div className="panel" onClick={(e) => e.stopPropagation()} style={modalPanel}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h3 style={{ margin: 0 }}>{job.title}</h3>
          <button className="btn btn-sm" onClick={onClose}>Close</button>
        </div>
        <p className="sub" style={{ marginTop: 4 }}>
          <span className="job-company-chip">{job.company_name}</span>
        </p>

        {job.jd_full && (
          <details style={{ margin: "0.75rem 0" }}>
            <summary style={{ cursor: "pointer" }}>Full JD</summary>
            <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 13, color: "var(--ink-2)" }}>
              {job.jd_full}
            </pre>
          </details>
        )}

        {stages.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <p className="eyebrow">Stages</p>
            <div className="job-chip-row">
              {stages.map((s, i) => (
                <span key={i} className="job-chip job-chip-soft">{s.name || s}</span>
              ))}
            </div>
          </div>
        )}

        {job.apply_mode === "external" ? (
          <div className="stack" style={{ gap: 8 }}>
            <p className="sub" style={{ margin: 0 }}>This role uses an external application portal.</p>
            <div>
              <button className="btn btn-main" onClick={handleExternalClick}>Open external link</button>
              <button className="btn btn-sm" style={{ marginLeft: 8 }} onClick={handleConfirm} disabled={submitting}>
                I have applied — confirm
              </button>
            </div>
          </div>
        ) : (
          <div className="stack" style={{ gap: 12 }}>
            {extraFields.length === 0 && (
              <p className="sub" style={{ margin: 0 }}>No additional info required — click Submit to apply.</p>
            )}
            {extraFields.map((f) => (
              <div key={f.key || f.name}>
                <label className="eyebrow" style={{ display: "block", marginBottom: 4 }}>
                  {f.label || f.name}{f.required ? " *" : ""}
                </label>
                {f.type === "textarea" ? (
                  <textarea
                    rows={4}
                    value={extra[f.key || f.name] || ""}
                    onChange={(e) => setExtra({ ...extra, [f.key || f.name]: e.target.value })}
                  />
                ) : f.type === "dropdown" ? (
                  <select
                    value={extra[f.key || f.name] || ""}
                    onChange={(e) => setExtra({ ...extra, [f.key || f.name]: e.target.value })}
                  >
                    <option value="">Select…</option>
                    {(f.options || []).map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                  </select>
                ) : (
                  <input
                    type={f.type === "number" ? "number" : "text"}
                    value={extra[f.key || f.name] || ""}
                    onChange={(e) => setExtra({ ...extra, [f.key || f.name]: e.target.value })}
                  />
                )}
              </div>
            ))}
            <div>
              <button className="btn btn-main" onClick={handleApply} disabled={submitting}>
                {submitting ? "Submitting…" : "Submit application"}
              </button>
            </div>
          </div>
        )}

        {msg && (
          <p className={msg.includes("submitted") || msg.includes("applied") ? "sub" : "error"} style={{ marginTop: 10 }}>
            {msg}
          </p>
        )}
      </div>
    </div>
  );
}

function ApplicationsTab({ token }) {
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    apiFetch("/student/jobs-v2", { token })
      .then(setJobs).catch(() => {})
      .finally(() => setLoading(false));
  }, []);
  const mine = useMemo(() => jobs.filter((j) => j.stage_status), [jobs]);

  if (loading) return <p className="sub">Loading…</p>;
  if (!mine.length) return (
    <div className="card"><p className="sub" style={{ margin: 0 }}>You haven't applied to any jobs yet.</p></div>
  );

  return (
    <div className="stack" style={{ gap: "0.75rem" }}>
      <div className="section-head"><h2 style={{ margin: 0 }}>My Applications</h2></div>
      {mine.map((j) => (
        <article key={j.id} className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <h3 style={{ margin: 0 }}>{j.title}</h3>
              <p className="sub" style={{ margin: "0.25rem 0 0" }}>
                <span className="job-company-chip">{j.company_name}</span>
              </p>
            </div>
            <div className="job-chip-row">
              <span className="job-chip job-chip-soft">Stage {j.current_stage_order}</span>
              <span className="job-chip">{j.stage_status}</span>
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

function ProfileTab({ token }) {
  const [profile, setProfile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    apiFetch("/student/profile", { token }).then(setProfile).catch((e) => setMsg(e.message));
  }, []);

  if (!profile) return <p className="sub">Loading…</p>;

  function field(key, label, type = "text", { readOnly = false } = {}) {
    return (
      <div>
        <label className="eyebrow" style={{ display: "block", marginBottom: 4 }}>
          {label}{readOnly ? <span className="sub" style={{ marginLeft: 6, fontSize: 11 }}>(placement-managed)</span> : null}
        </label>
        {type === "textarea" ? (
          <textarea rows={3} value={profile[key] || ""}
            readOnly={readOnly}
            onChange={(e) => !readOnly && setProfile({ ...profile, [key]: e.target.value })} />
        ) : (
          <input type={type} value={profile[key] ?? ""}
            readOnly={readOnly}
            style={readOnly ? { background: "#f1f5f9", color: "#475569", cursor: "not-allowed" } : undefined}
            onChange={(e) => !readOnly && setProfile({ ...profile, [key]: e.target.value })} />
        )}
      </div>
    );
  }

  async function save() {
    setSaving(true); setMsg("");
    try {
      await apiFetch("/student/profile", { token, method: "PUT", body: profile });
      setMsg("Saved.");
    } catch (e) { setMsg(e.message); }
    finally { setSaving(false); }
  }

  return (
    <div className="stack" style={{ gap: "1.25rem" }}>
      <div style={{
        background: "linear-gradient(135deg, var(--brand) 0%, var(--brand-2) 100%)",
        borderRadius: "var(--radius-lg)", padding: "1.5rem", color: "#fff",
      }}>
        <h2 style={{ color: "#fff", margin: 0 }}>{profile.name || "—"}</h2>
        <p style={{ color: "rgba(255,255,255,0.85)", margin: "0.25rem 0 0" }}>{profile.email}</p>
        {profile.branch && (
          <p style={{ color: "rgba(255,255,255,0.7)", margin: "0.15rem 0 0", fontSize: "0.85rem" }}>
            {profile.branch}{profile.cgpa ? ` · CGPA ${Number(profile.cgpa).toFixed(2)}` : ""}
            {profile.placement_status && profile.placement_status !== "unplaced"
              ? ` · ${profile.placement_status}${profile.placed_band ? ` (${profile.placed_band})` : ""}` : ""}
          </p>
        )}
      </div>

      <div className="card">
        <div className="stack" style={{ gap: "0.75rem" }}>
          {field("name", "Name")}
          <div className="form-2col">
            {field("usn", "USN", "text", { readOnly: true })}
            {field("branch", "Branch", "text", { readOnly: true })}
          </div>
          <div className="form-2col">
            {field("batch", "Batch")}
            {field("degree_level", "Degree Level")}
          </div>
          <div className="form-3col">
            {field("cgpa", "CGPA", "number", { readOnly: true })}
            {field("tenth_percent", "10th %", "number", { readOnly: true })}
            {field("twelfth_percent", "12th %", "number", { readOnly: true })}
          </div>
          {field("skills", "Skills (comma-separated)", "textarea")}
          {field("projects", "Projects", "textarea")}
          {field("certifications", "Certifications", "textarea")}
          {field("resume_link", "Resume Link (Drive / URL)")}

          <div>
            <button className="btn btn-main" onClick={save} disabled={saving}>
              {saving ? "Saving…" : "Save Profile"}
            </button>
            {msg && (
              <span className={msg === "Saved." ? "sub" : "error"} style={{ marginLeft: 12 }}>{msg}</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const modalBackdrop = {
  position: "fixed", inset: 0, background: "rgba(15,23,42,0.55)",
  display: "flex", alignItems: "center", justifyContent: "center",
  zIndex: 50, padding: 16,
};
const modalPanel = {
  width: "min(640px, 100%)", maxHeight: "85vh", overflow: "auto", padding: "1.5rem",
};
