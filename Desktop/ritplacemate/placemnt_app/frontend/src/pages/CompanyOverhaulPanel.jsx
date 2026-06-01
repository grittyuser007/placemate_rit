import { useEffect, useState } from "react";
import { apiFetch } from "../api";
import Sidebar from "../components/Sidebar";

const TABS = ["Jobs", "Profile"];

export default function CompanyOverhaulPanel({ token, user, onLogout, onUserUpdate }) {
  const [active, setActive] = useState("Jobs");
  return (
    <div className="app-bg">
      <div className="page-grid">
        <Sidebar label="Company Panel" user={user} onLogout={onLogout}>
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
          {active === "Profile" && <ProfileTab token={token} onUserUpdate={onUserUpdate} />}
        </section>
      </div>
    </div>
  );
}

function JobsTab({ token }) {
  const [jobs, setJobs] = useState([]);
  const [openJob, setOpenJob] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  useEffect(() => {
    apiFetch("/company/jobs", { token })
      .then((d) => setJobs(d || []))
      .catch((e) => setErr(e.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <p className="sub">Loading…</p>;
  if (err) return <p className="error">{err}</p>;

  return (
    <div className="stack" style={{ gap: "1rem" }}>
      <div className="section-head">
        <h2 style={{ margin: 0 }}>Your Jobs</h2>
        <p className="sub" style={{ margin: 0 }}>{jobs.length} total</p>
      </div>

      {jobs.length === 0 ? (
        <div className="card">
          <p className="sub" style={{ margin: 0 }}>
            No jobs yet. The placement department creates and publishes jobs on your behalf.
          </p>
        </div>
      ) : (
        jobs.map((j) => (
          <article key={j.id} className="card">
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
              <div style={{ flex: 1 }}>
                <h3 style={{ margin: 0 }}>{j.title}</h3>
                <p className="sub" style={{ margin: "0.25rem 0" }}>
                  {j.location || "—"} · {j.ctc_lpa ? `${j.ctc_lpa} LPA` : "—"}
                </p>
                <div className="job-chip-row" style={{ marginTop: 6 }}>
                  <span className={`job-chip ${j.status === "published" ? "" : "job-chip-soft"}`}>
                    {j.status}
                  </span>
                  <span className="job-chip job-chip-soft">{j.apply_mode}</span>
                </div>
              </div>
              <button className="btn btn-main" onClick={() => setOpenJob(j)}>
                Applicants
              </button>
            </div>
          </article>
        ))
      )}

      {openJob && <ApplicationsModal job={openJob} token={token} onClose={() => setOpenJob(null)} />}
    </div>
  );
}

function ApplicationsModal({ job, token, onClose }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [activeStage, setActiveStage] = useState(1);
  const [selected, setSelected] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [bulkResult, setBulkResult] = useState(null);

  const reload = () => {
    setErr("");
    apiFetch(`/company/jobs/${job.id}/applications`, { token })
      .then(setData)
      .catch((e) => setErr(e.message));
  };
  useEffect(reload, []);

  const toggle = (id) => {
    const s = new Set(selected); s.has(id) ? s.delete(id) : s.add(id); setSelected(s);
  };

  const act = async (action) => {
    const ids = [...selected];
    if (!ids.length) return alert("Select students first");
    setBusy(true); setErr("");
    try {
      await apiFetch(`/company/jobs/${job.id}/stages/${activeStage}/${action}`, {
        token, method: "POST", body: { studentUserIds: ids },
      });
      setSelected(new Set()); reload();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  const advance = async () => {
    const nextDate = prompt("Optional next-stage date (YYYY-MM-DD HH:mm), blank to skip:");
    setBusy(true); setErr("");
    try {
      await apiFetch(`/company/jobs/${job.id}/stages/${activeStage}/advance`, {
        token, method: "POST", body: { nextDate: nextDate || null },
      });
      reload();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  const parseIdentifiers = (text) => {
    return text
      .split(/[\r\n,;\t]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => s.replace(/^"|"$/g, ""));
  };

  const onBulkFile = async (file) => {
    if (!file) return;
    const text = await file.text();
    // If CSV with header, try to pick email/usn column; else dump everything
    const lines = text.split(/\r?\n/).filter(Boolean);
    if (lines.length && lines[0].includes(",")) {
      const header = lines[0].split(",").map((h) => h.trim().toLowerCase());
      const idx = header.findIndex((h) => /email|usn|user[_ ]?id/.test(h));
      if (idx >= 0) {
        const vals = lines.slice(1).map((l) => l.split(",")[idx]?.trim()).filter(Boolean);
        setBulkText(vals.join("\n"));
        return;
      }
    }
    setBulkText(text);
  };

  const runBulk = async () => {
    const identifiers = parseIdentifiers(bulkText);
    if (!identifiers.length) return alert("Paste or upload identifiers first");
    if (!confirm(`Qualify ${identifiers.length} identifier(s) at this stage and reject everyone else here?`)) return;
    setBusy(true); setErr(""); setBulkResult(null);
    try {
      const out = await apiFetch(`/company/jobs/${job.id}/stages/${activeStage}/bulk-qualify`, {
        token, method: "POST", body: { identifiers },
      });
      setBulkResult(out);
      setBulkText("");
      reload();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  return (
    <div onClick={onClose} style={modalBackdrop}>
      <div className="panel" onClick={(e) => e.stopPropagation()} style={modalPanel}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h3 style={{ margin: 0 }}>{job.title} — Applicants</h3>
          <button className="btn btn-sm" onClick={onClose}>Close</button>
        </div>

        {err && <p className="error">{err}</p>}
        {!data && !err && <p className="sub">Loading…</p>}

        {data && (() => {
          const stages = (data.stages || []).length ? data.stages : [{ order: 1, name: "Application" }];
          const current = stages.find((s) => (s.order ?? 0) === activeStage) || {};
          const rowsForStage = (data.applications || [])
            .map((a) => {
              const histAtStage = (a.history || []).filter((h) => h.stage_order === activeStage);
              if (a.current_stage_order === activeStage) {
                return { ...a, _displayStatus: a.stage_status, _actionable: true };
              }
              if (a.current_stage_order > activeStage) {
                return { ...a, _displayStatus: "proceeded", _actionable: false, _note: histAtStage[histAtStage.length - 1]?.note };
              }
              const rej = histAtStage.find((h) => h.status === "rejected");
              if (rej) return { ...a, _displayStatus: "rejected", _actionable: false, _note: rej.note };
              return null;
            })
            .filter(Boolean);

          return (
            <>
              <div className="job-chip-row" style={{ marginTop: 12, marginBottom: 12 }}>
                {stages.map((s, i) => {
                  const order = s.order ?? i + 1;
                  const count = (data.applications || []).filter((a) => a.current_stage_order === order).length;
                  return (
                    <button
                      key={order}
                      className={`job-chip ${activeStage === order ? "" : "job-chip-soft"}`}
                      style={{ border: "none", cursor: "pointer" }}
                      onClick={() => { setActiveStage(order); setSelected(new Set()); }}
                    >
                      {s.name || `Stage ${order}`} · {count}
                    </button>
                  );
                })}
              </div>

              {rowsForStage.length === 0 ? (
                <p className="sub">No students for this stage.</p>
              ) : (
                <table className="excel-table">
                  <thead>
                    <tr>
                      <th></th><th>USN</th><th>Name</th><th>Branch</th><th>CGPA</th><th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rowsForStage.map((a) => (
                      <tr key={a.id} style={a._actionable ? {} : { opacity: 0.7 }}>
                        <td>
                          {a._actionable
                            ? <input type="checkbox" checked={selected.has(a.user_id)} onChange={() => toggle(a.user_id)} />
                            : null}
                        </td>
                        <td>{a.usn || "—"}</td>
                        <td>{a.name}</td>
                        <td>{a.branch || "—"}</td>
                        <td>{a.cgpa ?? "—"}</td>
                        <td><CoStatusChip status={a._displayStatus} note={a._note} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {!current.is_application && (
                <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                  <button className="btn btn-main" onClick={() => act("qualify")} disabled={busy}>Qualify selected</button>
                  <button className="btn btn-sm" onClick={() => act("reject")} disabled={busy}>Reject selected</button>
                  <button className="btn btn-sm" onClick={advance} disabled={busy}>Advance qualified → next</button>
                </div>
              )}

              {!current.is_application && (
                <div className="card" style={{ marginTop: 12, padding: 12, background: "#fafbff" }}>
                  <div className="eyebrow" style={{ marginBottom: 6 }}>Bulk qualify (CSV / paste)</div>
                  <p className="sub" style={{ marginTop: 0, fontSize: 12 }}>
                    Upload a CSV (with an <code>email</code> or <code>usn</code> column) or paste identifiers — one per line.
                    Matched students at this stage are qualified, and everyone else still at this stage is rejected and emailed automatically.
                  </p>
                  <div style={{ display: "flex", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
                    <input type="file" accept=".csv,text/csv,text/plain"
                      onChange={(e) => onBulkFile(e.target.files?.[0])} disabled={busy} />
                  </div>
                  <textarea rows={4} placeholder="email or USN per line" value={bulkText}
                    onChange={(e) => setBulkText(e.target.value)} disabled={busy}
                    style={{ width: "100%", fontFamily: "monospace", fontSize: 12 }} />
                  <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center" }}>
                    <button className="btn btn-main" onClick={runBulk} disabled={busy || !bulkText.trim()}>
                      Qualify list & reject rest
                    </button>
                    {bulkResult && (
                      <span className="sub" style={{ fontSize: 12 }}>
                        Qualified: <b>{bulkResult.qualified}</b> · Rejected: <b>{bulkResult.rejected}</b>
                        {bulkResult.unmatched?.length ? ` · Unmatched: ${bulkResult.unmatched.length}` : ""}
                      </span>
                    )}
                  </div>
                  {bulkResult?.unmatched?.length ? (
                    <p className="sub" style={{ fontSize: 12, marginTop: 6, color: "#991b1b" }}>
                      Not found at this stage: {bulkResult.unmatched.join(", ")}
                    </p>
                  ) : null}
                </div>
              )}
              <p className="sub" style={{ marginTop: 12, fontSize: "0.8rem" }}>
                Students you qualify or reject are emailed automatically.
              </p>
            </>
          );
        })()}
      </div>
    </div>
  );
}

function CoStatusChip({ status, note }) {
  const map = {
    in_progress: { bg: "#eef2ff", fg: "#3730a3", label: "In progress" },
    qualified:   { bg: "#dcfce7", fg: "#166534", label: "Qualified" },
    rejected:    { bg: "#fee2e2", fg: "#991b1b", label: "Rejected" },
    accepted:    { bg: "#cffafe", fg: "#155e75", label: "Accepted" },
    proceeded:   { bg: "#f1f5f9", fg: "#475569", label: "Proceeded →" },
  };
  const c = map[status] || { bg: "#f1f5f9", fg: "#475569", label: status || "—" };
  return (
    <span title={note || ""} style={{
      background: c.bg, color: c.fg, padding: "2px 8px", borderRadius: 999, fontSize: 12, fontWeight: 500,
    }}>{c.label}</span>
  );
}

function ProfileTab({ token, onUserUpdate }) {
  const [profile, setProfile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    apiFetch("/company/profile", { token }).then(setProfile).catch((e) => setMsg(e.message));
  }, []);

  if (!profile) return <p className="sub">Loading…</p>;

  async function save() {
    setSaving(true); setMsg("");
    try {
      const updated = await apiFetch("/company/profile", {
        token, method: "PUT",
        body: {
          name: profile.name,
          companyName: profile.company_name,
          description: profile.description || "",
        },
      });
      setProfile(updated);
      if (onUserUpdate) onUserUpdate({ name: updated.name });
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
        <h2 style={{ color: "#fff", margin: 0 }}>{profile.company_name || "—"}</h2>
        <p style={{ color: "rgba(255,255,255,0.85)", margin: "0.25rem 0 0" }}>
          {profile.name} · {profile.email}
        </p>
      </div>

      <div className="card">
        <div className="stack" style={{ gap: "0.75rem" }}>
          <div>
            <label className="eyebrow" style={{ display: "block", marginBottom: 4 }}>Contact Name</label>
            <input value={profile.name || ""} onChange={(e) => setProfile({ ...profile, name: e.target.value })} />
          </div>
          <div>
            <label className="eyebrow" style={{ display: "block", marginBottom: 4 }}>Company Name</label>
            <input value={profile.company_name || ""}
              onChange={(e) => setProfile({ ...profile, company_name: e.target.value })} />
          </div>
          <div>
            <label className="eyebrow" style={{ display: "block", marginBottom: 4 }}>Description</label>
            <textarea rows={4} value={profile.description || ""}
              onChange={(e) => setProfile({ ...profile, description: e.target.value })} />
          </div>
          <div>
            <button className="btn btn-main" onClick={save} disabled={saving}>
              {saving ? "Saving…" : "Save"}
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
  width: "min(820px, 100%)", maxHeight: "85vh", overflow: "auto", padding: "1.5rem",
};
