import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "../api";
import Sidebar from "../components/Sidebar";

const TABS = [
  { id: "dashboard", label: "Dashboard" },
  { id: "companies", label: "Job Listings" },
  { id: "company-dash", label: "Job Tracker" },
  { id: "users", label: "Users" },
  { id: "group-mail", label: "Group Mail" },
  { id: "settings", label: "Settings" },
  { id: "bulk-upload", label: "Bulk Upload" },
];

export default function PlacementOverhaulPanel({ token, user, onLogout }) {
  const [tab, setTab] = useState("dashboard");
  const [selectedJob, setSelectedJob] = useState(null);
  const ctx = useMemo(() => ({ token, role: user?.role }), [token, user]);
  return (
    <div className="app-bg">
      <div className="page-grid">
        <Sidebar label="Placement Panel" user={user} onLogout={onLogout}>
          {TABS.map((t) => (
            <button
              key={t.id}
              className={tab === t.id ? "tab active" : "tab"}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </Sidebar>
        <section className="content panel" style={{ position: "relative" }}>
          {tab === "dashboard" && <Dashboard ctx={ctx} />}
          {tab === "companies" && <Companies ctx={ctx} onOpen={(id) => { setSelectedJob(id); setTab("company-dash"); }} />}
          {tab === "company-dash" && <CompanyDashboard ctx={ctx} jobId={selectedJob} setJobId={setSelectedJob} />}
          {tab === "new-job" && <NewJobWizard ctx={ctx} onCreated={() => setTab("companies")} onCancel={() => setTab("dashboard")} />}
          {tab === "users" && <UsersPanel ctx={ctx} />}
          {tab === "group-mail" && <GroupMail ctx={ctx} />}
          {tab === "settings" && <Settings ctx={ctx} />}
          {tab === "bulk-upload" && <BulkUpload ctx={ctx} />}

          {tab !== "new-job" && (
            <button
              className="btn btn-main"
              onClick={() => setTab("new-job")}
              title="Create a new job"
              style={{
                position: "fixed", bottom: 28, right: 28, zIndex: 40,
                borderRadius: 999, padding: "0.9rem 1.4rem",
                boxShadow: "0 10px 25px rgba(91, 141, 239, 0.4)",
                fontWeight: 700, fontSize: 15,
              }}
            >
              + New Job
            </button>
          )}
        </section>
      </div>
    </div>
  );
}

// --- Dashboard (with Today's Priority embedded) ---
function Dashboard({ ctx }) {
  const [data, setData] = useState(null);
  const [priority, setPriority] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    apiFetch("/placement/dashboard-summary", { token: ctx.token })
      .then(setData).catch((e) => setErr(e.message));
    apiFetch("/placement/today-priority", { token: ctx.token })
      .then(setPriority).catch(() => {});
  }, [ctx.token]);
  if (err) return <p className="error">{err}</p>;
  if (!data) return <p className="sub">Loading…</p>;
  return (
    <div className="stack" style={{ gap: "1.25rem" }}>
      <div className="section-head"><h2 style={{ margin: 0 }}>Dashboard</h2></div>

      {priority && <PriorityWidget data={priority} />}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
        <Stat label="Students" value={data.totals.students} />
        <Stat label="Companies with published jobs" value={data.totals.companies_visited} />
        <Stat label="Placed" value={data.totals.placed} />
      </div>
      <Chart title="Placed by branch" rows={data.branch} keyField="branch" valueField="placed" />
      <Chart title="Companies visited (last 6 mo)" rows={data.visited} keyField="month" valueField="companies" />
      <Chart title="Placed by band" rows={data.band} keyField="band" valueField="placed" />
      <Chart title="Placed by CGPA bucket" rows={data.cgpa} keyField="bucket" valueField="placed" />
      <Chart title="Placed by company" rows={data.byCompany} keyField="company" valueField="placed" />
    </div>
  );
}

function PriorityWidget({ data }) {
  return (
    <div className="card" style={{
      background: "linear-gradient(135deg, var(--brand) 0%, var(--brand-2) 100%)",
      color: "#fff", borderColor: "transparent",
    }}>
      <h3 style={{ marginTop: 0, color: "#fff" }}>Today's Priority</h3>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <div>
          <p className="eyebrow" style={{ color: "rgba(255,255,255,0.8)" }}>Today's events</p>
          {data.today.length === 0
            ? <p style={{ margin: 0, color: "rgba(255,255,255,0.85)" }}>Nothing today.</p>
            : <ul style={{ margin: 0, paddingLeft: 18 }}>
                {data.today.map((t, i) => (
                  <li key={i} style={{ marginBottom: 4 }}>
                    {t.company} — {t.title} — <b>{t.stage}</b> @ {new Date(t.deadline).toLocaleString()}
                  </li>
                ))}
              </ul>}
        </div>
        <div>
          <p className="eyebrow" style={{ color: "rgba(255,255,255,0.8)" }}>
            Stale ({data.stale_threshold_days}+ days)
          </p>
          {data.stale.length === 0
            ? <p style={{ margin: 0, color: "rgba(255,255,255,0.85)" }}>None.</p>
            : <ul style={{ margin: 0, paddingLeft: 18 }}>
                {data.stale.map((t, i) => (
                  <li key={i} style={{ marginBottom: 4 }}>
                    {t.company} — {t.title} — last activity {new Date(t.last_activity_at).toLocaleDateString()}
                  </li>
                ))}
              </ul>}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="metric-card">
      <p>{label}</p>
      <h3>{value ?? 0}</h3>
    </div>
  );
}

function Chart({ title, rows, keyField, valueField }) {
  const max = Math.max(1, ...(rows || []).map((r) => Number(r[valueField] || 0)));
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>{title}</h3>
      {(rows || []).length === 0 ? <p className="sub" style={{ margin: 0 }}>No data</p> :
        rows.map((r, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", marginBottom: 6 }}>
            <div style={{ width: 160, fontSize: 13, color: "var(--ink-2)" }}>{r[keyField]}</div>
            <div style={{ flex: 1, background: "var(--surface-2, #eef2ff)", height: 18, borderRadius: 6, overflow: "hidden" }}>
              <div style={{
                width: `${(Number(r[valueField]) / max) * 100}%`,
                background: "linear-gradient(90deg, var(--brand), var(--brand-2))",
                height: "100%",
              }} />
            </div>
            <div style={{ width: 50, textAlign: "right", fontSize: 13, fontWeight: 600 }}>{r[valueField]}</div>
          </div>
        ))}
    </div>
  );
}

// --- Companies list ---
function Companies({ ctx, onOpen }) {
  const [list, setList] = useState([]);
  const [q, setQ] = useState("");
  const [stage, setStage] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (stage) params.set("stage", stage);
    setErr("");
    apiFetch(`/placement/companies-dashboard?${params}`, { token: ctx.token })
      .then((d) => setList(d || []))
      .catch((e) => setErr(e.message));
  }, [ctx.token, q, stage]);
  return (
    <div className="stack" style={{ gap: "1rem" }}>
      <div className="section-head">
        <div>
          <h2 style={{ margin: 0 }}>Job Listings</h2>
          <p className="sub" style={{ margin: "4px 0 0" }}>Published jobs only. To manage company accounts, go to <b>Users → Companies</b>.</p>
        </div>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <input placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
        <input placeholder="Stage #" value={stage} onChange={(e) => setStage(e.target.value)} style={{ width: 100 }} />
      </div>
      {err && <p className="error">{err}</p>}
      <div className="card" style={{ padding: 0, overflow: "hidden" }}>
        <table className="excel-table">
          <thead><tr><th>Company</th><th>Job</th><th>Published</th><th>Top stage</th><th></th></tr></thead>
          <tbody>
            {list.length === 0 ? (
              <tr><td colSpan={5} style={{ textAlign: "center", color: "var(--ink-2)", padding: "1rem" }}>
                No published jobs yet. Create one with the <b>+ New Job</b> button, or run <code>npm run seed:demo</code> in /backend.
              </td></tr>
            ) : list.map((j) => (
              <tr key={j.id}>
                <td>{j.company_name}</td>
                <td>{j.title}</td>
                <td>{j.published_at ? new Date(j.published_at).toLocaleDateString() : "—"}</td>
                <td style={{ textAlign: "center" }}>{j.top_stage ?? "—"}</td>
                <td><button className="btn btn-sm" onClick={() => onOpen(j.id)}>Open</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// --- Company Dashboard (per-job stage manager) ---
function CompanyDashboard({ ctx, jobId, setJobId }) {
  const [job, setJob] = useState(null);
  const [apps, setApps] = useState([]);
  const [stageView, setStageView] = useState(1);
  const [selected, setSelected] = useState(new Set());
  const [usnFilter, setUsnFilter] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [bulkResult, setBulkResult] = useState(null);
  const reload = () => {
    if (!jobId) return;
    setErr("");
    apiFetch(`/placement/jobs/${jobId}`, { token: ctx.token }).then(setJob).catch((e) => setErr(e.message));
    apiFetch(`/placement/jobs/${jobId}/applications`, { token: ctx.token }).then(setApps).catch((e) => setErr(e.message));
  };
  useEffect(reload, [ctx.token, jobId]);
  if (!jobId) return <p className="sub">Pick a job from the <b>Job Listings</b> tab.</p>;
  if (!job) return <p className="sub">{err ? <span className="error">{err}</span> : "Loading…"}</p>;
  const stages = job.stages || [];
  const current = stages.find((s) => s.order === stageView) || {};

  // Rows for the visible stage: students currently here + those who passed through and moved on.
  const rowsForStage = apps
    .map((a) => {
      const histAtStage = (a.history || []).filter((h) => h.stage_order === stageView);
      if (a.current_stage_order === stageView) {
        return { ...a, _displayStatus: a.stage_status, _actionable: true };
      }
      if (a.current_stage_order > stageView) {
        return { ...a, _displayStatus: "proceeded", _actionable: false, _note: histAtStage[histAtStage.length - 1]?.note };
      }
      // current_stage_order < stageView: either rejected at an earlier stage or never reached
      const rej = histAtStage.find((h) => h.status === "rejected");
      if (rej) return { ...a, _displayStatus: "rejected", _actionable: false, _note: rej.note };
      return null;
    })
    .filter(Boolean)
    .filter((a) => !usnFilter || (a.usn || "").toLowerCase().includes(usnFilter.toLowerCase()));

  const toggle = (id) => {
    const s = new Set(selected); s.has(id) ? s.delete(id) : s.add(id); setSelected(s);
  };
  const act = async (action) => {
    const ids = [...selected];
    if (!ids.length) return alert("Select students first");
    if (current.is_application) return alert("Application stage is fixed and non-editable");
    setBusy(true); setErr("");
    try {
      await apiFetch(`/placement/jobs/${jobId}/stages/${stageView}/${action}`,
        { token: ctx.token, method: "POST", body: { studentUserIds: ids } });
      setSelected(new Set()); reload();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };
  const advance = async () => {
    const nextDate = prompt("Optional next-stage date (YYYY-MM-DD HH:mm), blank to skip:");
    setBusy(true); setErr("");
    try {
      await apiFetch(`/placement/jobs/${jobId}/stages/${stageView}/advance`,
        { token: ctx.token, method: "POST", body: { nextDate: nextDate || null } });
      reload();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };
  const parseIdentifiers = (text) => text.split(/[\r\n,;\t]+/).map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
  const onBulkFile = async (file) => {
    if (!file) return;
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter(Boolean);
    if (lines.length && lines[0].includes(",")) {
      const header = lines[0].split(",").map((h) => h.trim().toLowerCase());
      const idx = header.findIndex((h) => /email|usn|user[_ ]?id/.test(h));
      if (idx >= 0) {
        setBulkText(lines.slice(1).map((l) => l.split(",")[idx]?.trim()).filter(Boolean).join("\n"));
        return;
      }
    }
    setBulkText(text);
  };
  const runBulk = async () => {
    const identifiers = parseIdentifiers(bulkText);
    if (!identifiers.length) return alert("Paste or upload identifiers first");
    if (current.is_application) return alert("Application stage is fixed and non-editable");
    if (!window.confirm(`Qualify ${identifiers.length} identifier(s) at this stage and reject everyone else here?`)) return;
    setBusy(true); setErr(""); setBulkResult(null);
    try {
      const out = await apiFetch(`/placement/jobs/${jobId}/stages/${stageView}/bulk-qualify`,
        { token: ctx.token, method: "POST", body: { identifiers } });
      setBulkResult(out);
      setBulkText("");
      reload();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  const downloadCSV = (scope) => {
    const extraDefs = Array.isArray(job.extra_fields) ? job.extra_fields : [];
    const extraKeys = extraDefs.map((f) => f.label || f.name || f.key || "field");
    const baseCols = [
      "USN", "Name", "Email", "Branch", "Batch", "Degree",
      "CGPA", "10th %", "12th %",
      "Skills", "Certifications", "Projects", "Resume Link",
      "Current Stage", "Status", "Placement Status", "Placed Band",
      "Applied At",
      ...extraKeys,
    ];
    // Application stage (is_application) = everyone who ever applied; otherwise
    // only students currently sitting at the selected stage.
    const viewedStage = stages.find((s) => s.order === stageView) || {};
    const subset = scope === "stage" && !viewedStage.is_application
      ? apps.filter((a) => a.current_stage_order === stageView)
      : apps;
    const escape = (v) => {
      const s = v == null ? "" : String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const stageName = (n) => (stages.find((s) => s.order === n)?.name) || `Stage ${n}`;
    const rows = subset.map((a) => {
      const ef = a.extra_fields_response || {};
      const extras = extraDefs.map((f) => {
        const key = f.name || f.key || f.label;
        const v = ef[key] ?? ef[f.label] ?? "";
        return Array.isArray(v) ? v.join("; ") : (typeof v === "object" ? JSON.stringify(v) : v);
      });
      return [
        a.usn || "", a.name || "", a.email || "",
        a.branch || "", a.batch || "", a.degree_level || "",
        a.cgpa ?? "", a.tenth_percent ?? "", a.twelfth_percent ?? "",
        a.skills || "", a.certifications || "", a.projects || "", a.resume_link || "",
        `${a.current_stage_order}. ${stageName(a.current_stage_order)}`,
        a.stage_status || "", a.placement_status || "", a.placed_band || "",
        a.created_at ? new Date(a.created_at).toISOString() : "",
        ...extras,
      ].map(escape).join(",");
    });
    const csv = [baseCols.map(escape).join(","), ...rows].join("\r\n");
    const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeCompany = (job.company_name || "company").replace(/[^a-z0-9]+/gi, "_");
    const safeTitle = (job.title || "job").replace(/[^a-z0-9]+/gi, "_");
    const suffix = scope === "stage" && !viewedStage.is_application
      ? `_stage${stageView}`
      : "_all";
    a.href = url;
    a.download = `${safeCompany}_${safeTitle}${suffix}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="stack" style={{ gap: "1rem" }}>
      <div className="section-head">
        <div>
          <button className="btn btn-sm" onClick={() => setJobId(null)}>← Back</button>
          <h2 style={{ margin: "0.5rem 0 0" }}>{job.company_name} — {job.title}</h2>
        </div>
      </div>
      {err && <p className="error">{err}</p>}
      <div className="card">
        <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: 0, color: "var(--ink-2)", fontSize: 13 }}>
          {job.jd_full || job.description}
        </pre>
      </div>
      <div className="card" style={{ padding: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 240 }}>
            <div className="eyebrow" style={{ marginBottom: 6 }}>Stage deadlines</div>
            {stages.length === 0 ? (
              <p className="sub" style={{ margin: 0 }}>No stages configured.</p>
            ) : (
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
                {stages.map((s) => {
                  const count = apps.filter((a) => a.current_stage_order === s.order).length;
                  const d = s.deadline ? new Date(s.deadline) : null;
                  return (
                    <li key={s.order} style={{ marginBottom: 2 }}>
                      <b>{s.order}. {s.name}</b>
                      {" — "}{d ? d.toLocaleString() : <span className="sub">no deadline</span>}
                      {" · "}<span className="sub">{count} student{count === 1 ? "" : "s"} here</span>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="sub" style={{ marginTop: 8, marginBottom: 0, fontSize: 12 }}>
              Total applicants: <b>{apps.length}</b>
            </p>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <button className="btn btn-sm" onClick={() => downloadCSV("all")}>Download CSV (all)</button>
            <button className="btn btn-sm" onClick={() => downloadCSV("stage")}>
              CSV (stage {stageView})
            </button>
          </div>
        </div>
      </div>
      <div className="job-chip-row">
        {stages.map((s) => (
          <button
            key={s.order}
            className={`job-chip ${stageView === s.order ? "" : "job-chip-soft"}`}
            style={{ border: "none", cursor: "pointer" }}
            onClick={() => setStageView(s.order)}
          >
            {s.order}. {s.name}{s.is_application ? " (locked)" : ""}
          </button>
        ))}
      </div>
      <input placeholder="Filter by USN" value={usnFilter} onChange={(e) => setUsnFilter(e.target.value)} />
      <div className="card" style={{ padding: 0, overflow: "hidden" }}>
        <table className="excel-table">
          <thead><tr><th></th><th>USN</th><th>Name</th><th>Email</th><th>Branch</th><th>CGPA</th><th>Status</th></tr></thead>
          <tbody>
            {rowsForStage.length === 0 ? (
              <tr><td colSpan={7} style={{ textAlign: "center", color: "var(--ink-2)", padding: "1rem" }}>No students for this stage.</td></tr>
            ) : rowsForStage.map((a) => (
              <tr key={a.id} style={a._actionable ? {} : { opacity: 0.7 }}>
                <td>
                  {a._actionable
                    ? <input type="checkbox" checked={selected.has(a.user_id)} onChange={() => toggle(a.user_id)} />
                    : null}
                </td>
                <td>{a.usn || "—"}</td><td>{a.name}</td><td>{a.email}</td>
                <td>{a.branch || "—"}</td><td>{a.cgpa ?? "—"}</td>
                <td><StageStatusChip status={a._displayStatus} note={a._note} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!current.is_application && (
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn btn-main" onClick={() => act("qualify")} disabled={busy}>Qualify selected</button>
          <button className="btn btn-sm" onClick={() => act("reject")} disabled={busy}>Reject selected</button>
          <button className="btn btn-sm" onClick={advance} disabled={busy}>Advance qualified → next stage</button>
        </div>
      )}
      {!current.is_application && (
        <div className="card" style={{ padding: 12, background: "#fafbff" }}>
          <div className="eyebrow" style={{ marginBottom: 6 }}>Bulk qualify (CSV / paste)</div>
          <p className="sub" style={{ marginTop: 0, fontSize: 12 }}>
            Upload a CSV (with an <code>email</code> or <code>usn</code> column) or paste identifiers — one per line.
            Matched students at this stage are qualified; everyone else still at this stage is rejected and emailed automatically.
          </p>
          <input type="file" accept=".csv,text/csv,text/plain"
            onChange={(e) => onBulkFile(e.target.files?.[0])} disabled={busy} />
          <textarea rows={4} placeholder="email or USN per line" value={bulkText}
            onChange={(e) => setBulkText(e.target.value)} disabled={busy}
            style={{ width: "100%", marginTop: 8, fontFamily: "monospace", fontSize: 12 }} />
          <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center", flexWrap: "wrap" }}>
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
    </div>
  );
}

function StageStatusChip({ status, note }) {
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

// --- Users management ---
function UsersPanel({ ctx }) {
  const [view, setView] = useState("students");
  const isAdmin = ctx.role === "admin";
  return (
    <div className="stack" style={{ gap: "1rem" }}>
      <div className="section-head"><h2 style={{ margin: 0 }}>Users</h2></div>
      <div className="job-chip-row">
        {[
          { id: "students", label: "Students" },
          { id: "companies", label: "Companies" },
          { id: "placement", label: "Placement Dept" },
        ].map((t) => (
          <button key={t.id} className={`job-chip ${view === t.id ? "" : "job-chip-soft"}`}
            style={{ border: "none", cursor: "pointer" }}
            onClick={() => setView(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {view === "students" && <StudentsManager ctx={ctx} isAdmin={isAdmin} />}
      {view === "companies" && <CompaniesManager ctx={ctx} />}
      {view === "placement" && <PlacementDeptManager ctx={ctx} isAdmin={isAdmin} />}
    </div>
  );
}

function StudentsManager({ ctx, isAdmin }) {
  const [list, setList] = useState([]);
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [msg, setMsg] = useState("");
  const [loadErr, setLoadErr] = useState("");
  const [q, setQ] = useState("");
  const [branchF, setBranchF] = useState("");
  const [batchF, setBatchF] = useState("");
  const [statusF, setStatusF] = useState("");
  const [editing, setEditing] = useState(null);

  const reload = () => {
    setLoadErr("");
    apiFetch("/admin/students", { token: ctx.token })
      .then((r) => setList(r || []))
      .catch((e) => setLoadErr(e.message));
  };
  useEffect(reload, [ctx.token]);

  const branches = useMemo(
    () => Array.from(new Set(list.map((s) => s.branch).filter(Boolean))).sort(),
    [list]
  );
  const batches = useMemo(
    () => Array.from(new Set(list.map((s) => s.batch).filter(Boolean))).sort(),
    [list]
  );
  const statuses = useMemo(
    () => Array.from(new Set(list.map((s) => s.placement_status).filter(Boolean))).sort(),
    [list]
  );

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return list.filter((s) => {
      if (branchF && s.branch !== branchF) return false;
      if (batchF && s.batch !== batchF) return false;
      if (statusF && s.placement_status !== statusF) return false;
      if (!needle) return true;
      const hay = `${s.name || ""} ${s.email || ""} ${s.usn || ""} ${s.branch || ""} ${s.batch || ""} ${s.skills || ""}`.toLowerCase();
      return hay.includes(needle);
    });
  }, [list, q, branchF, batchF, statusF]);

  const add = async () => {
    setMsg("");
    try {
      await apiFetch("/admin/students", { token: ctx.token, method: "POST", body: form });
      setForm({ name: "", email: "", password: "" });
      reload();
    } catch (e) { setMsg(e.message); }
  };
  const del = async (id) => {
    if (!window.confirm("Remove this student?")) return;
    await apiFetch(`/admin/students/${id}`, { token: ctx.token, method: "DELETE" });
    reload();
  };

  return (
    <div className="stack" style={{ gap: "1rem" }}>
      {isAdmin && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Add student</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr) auto", gap: 8 }}>
            <input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <input placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <input placeholder="Temp password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            <button className="btn btn-main" onClick={add}>Add</button>
          </div>
          {msg && <p className="error" style={{ marginBottom: 0 }}>{msg}</p>}
        </div>
      )}

      <div className="card">
        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 1fr", gap: 8 }}>
          <input placeholder="Search name / email / USN / branch / skills…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={branchF} onChange={(e) => setBranchF(e.target.value)}>
            <option value="">All branches</option>
            {branches.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
          <select value={batchF} onChange={(e) => setBatchF(e.target.value)}>
            <option value="">All batches</option>
            {batches.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
          <select value={statusF} onChange={(e) => setStatusF(e.target.value)}>
            <option value="">All statuses</option>
            {statuses.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </div>
        <p className="sub" style={{ margin: "8px 0 0" }}>{filtered.length} of {list.length}</p>
      </div>

      {loadErr && <p className="error">{loadErr}</p>}
      <div className="card" style={{ padding: 0, overflow: "hidden" }}>
        <table className="excel-table">
          <thead><tr><th>Name</th><th>Email</th><th>USN</th><th>Branch</th><th>Batch</th><th>CGPA</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={8} style={{ textAlign: "center", color: "var(--ink-2)", padding: "1rem" }}>No students match.</td></tr>
            ) : filtered.map((s) => (
              <tr key={s.id}>
                <td>{s.name}</td><td>{s.email}</td><td>{s.usn || "—"}</td>
                <td>{s.branch || "—"}</td><td>{s.batch || "—"}</td><td>{s.cgpa ?? "—"}</td>
                <td>{s.placement_status || "—"}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  <button className="btn btn-sm" onClick={() => setEditing(s)}>Edit</button>
                  <button className="btn btn-sm" style={{ marginLeft: 6 }} onClick={() => del(s.id)}>Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <StudentEditModal
          ctx={ctx}
          student={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}
    </div>
  );
}

function StudentEditModal({ ctx, student, onClose, onSaved }) {
  const [f, setF] = useState({
    name: student.name || "", email: student.email || "", password: "",
    usn: student.usn || "", branch: student.branch || "",
    cgpa: student.cgpa ?? "", tenth_percent: student.tenth_percent ?? "", twelfth_percent: student.twelfth_percent ?? "",
    batch: student.batch || "", degree_level: student.degree_level || "",
    skills: student.skills || "", projects: student.projects || "",
    certifications: student.certifications || "", resume_link: student.resume_link || "",
    placement_status: student.placement_status || "", placed_band: student.placed_band || "",
  });
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);
  const upd = (k, v) => setF((p) => ({ ...p, [k]: v }));

  const save = async () => {
    setSaving(true); setMsg("");
    try {
      await apiFetch(`/admin/students/${student.id}`, { token: ctx.token, method: "PUT", body: f });
      onSaved();
    } catch (e) { setMsg(e.message); }
    finally { setSaving(false); }
  };

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.55)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50, padding: 16 }}>
      <div className="panel" onClick={(e) => e.stopPropagation()} style={{ width: "min(720px,100%)", maxHeight: "85vh", overflow: "auto", padding: "1.5rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h3 style={{ margin: 0 }}>Edit student</h3>
          <button className="btn btn-sm" onClick={onClose}>Close</button>
        </div>
        <div className="stack" style={{ gap: 10, marginTop: 12 }}>
          <div className="form-2col">
            <WizardField label="Name"><input value={f.name} onChange={(e) => upd("name", e.target.value)} /></WizardField>
            <WizardField label="Email"><input value={f.email} onChange={(e) => upd("email", e.target.value)} /></WizardField>
          </div>
          <WizardField label="Reset password (leave blank to keep)"><input value={f.password} onChange={(e) => upd("password", e.target.value)} /></WizardField>
          <div className="form-3col">
            <WizardField label="USN"><input value={f.usn} onChange={(e) => upd("usn", e.target.value)} /></WizardField>
            <WizardField label="Branch"><input value={f.branch} onChange={(e) => upd("branch", e.target.value)} /></WizardField>
            <WizardField label="Batch"><input value={f.batch} onChange={(e) => upd("batch", e.target.value)} /></WizardField>
          </div>
          <div className="form-3col">
            <WizardField label="CGPA"><input type="number" step="0.01" value={f.cgpa} onChange={(e) => upd("cgpa", e.target.value)} /></WizardField>
            <WizardField label="10th %"><input type="number" step="0.01" value={f.tenth_percent} onChange={(e) => upd("tenth_percent", e.target.value)} /></WizardField>
            <WizardField label="12th %"><input type="number" step="0.01" value={f.twelfth_percent} onChange={(e) => upd("twelfth_percent", e.target.value)} /></WizardField>
          </div>
          <div className="form-2col">
            <WizardField label="Degree level"><input value={f.degree_level} onChange={(e) => upd("degree_level", e.target.value)} /></WizardField>
            <WizardField label="Placement status">
              <select value={f.placement_status} onChange={(e) => upd("placement_status", e.target.value)}>
                <option value="">—</option>
                <option value="unplaced">unplaced</option>
                <option value="placed">placed</option>
                <option value="intern">intern</option>
                <option value="opted_out">opted_out</option>
              </select>
            </WizardField>
          </div>
          <WizardField label="Skills"><textarea rows={2} value={f.skills} onChange={(e) => upd("skills", e.target.value)} /></WizardField>
          <WizardField label="Projects"><textarea rows={2} value={f.projects} onChange={(e) => upd("projects", e.target.value)} /></WizardField>
          <WizardField label="Certifications"><textarea rows={2} value={f.certifications} onChange={(e) => upd("certifications", e.target.value)} /></WizardField>
          <WizardField label="Resume link"><input value={f.resume_link} onChange={(e) => upd("resume_link", e.target.value)} /></WizardField>
          <div>
            <button className="btn btn-main" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
            {msg && <span className="error" style={{ marginLeft: 12 }}>{msg}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

function CompaniesManager({ ctx }) {
  const [list, setList] = useState([]);
  const [form, setForm] = useState({ name: "", email: "", password: "", companyName: "", description: "" });
  const [msg, setMsg] = useState("");
  const [loadErr, setLoadErr] = useState("");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState(null);
  const reload = () => {
    setLoadErr("");
    apiFetch("/admin/companies", { token: ctx.token })
      .then((r) => setList(r || []))
      .catch((e) => setLoadErr(e.message));
  };
  useEffect(reload, [ctx.token]);

  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (!n) return list;
    return list.filter((c) =>
      `${c.company_name || ""} ${c.name || ""} ${c.email || ""} ${c.description || ""}`.toLowerCase().includes(n)
    );
  }, [list, q]);

  const add = async () => {
    setMsg("");
    try {
      await apiFetch("/admin/companies", { token: ctx.token, method: "POST", body: form });
      setForm({ name: "", email: "", password: "", companyName: "", description: "" });
      reload();
    } catch (e) { setMsg(e.message); }
  };
  const del = async (id) => {
    if (!window.confirm("Remove this company?")) return;
    await apiFetch(`/admin/companies/${id}`, { token: ctx.token, method: "DELETE" });
    reload();
  };
  return (
    <div className="stack" style={{ gap: "1rem" }}>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Add company</h3>
        <div className="stack" style={{ gap: 8 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <input placeholder="Company Name" value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} />
            <input placeholder="Contact Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <input placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <input placeholder="Temp password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </div>
          <textarea rows={2} placeholder="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <div><button className="btn btn-main" onClick={add}>Add company</button></div>
          {msg && <p className="error" style={{ marginBottom: 0 }}>{msg}</p>}
        </div>
      </div>

      <div className="card">
        <input placeholder="Search company / contact / email / description…" value={q} onChange={(e) => setQ(e.target.value)} />
        <p className="sub" style={{ margin: "8px 0 0" }}>{filtered.length} of {list.length}</p>
      </div>

      {loadErr && <p className="error">{loadErr}</p>}
      <div className="card" style={{ padding: 0, overflow: "hidden" }}>
        <table className="excel-table">
          <thead><tr><th>Company</th><th>Contact</th><th>Email</th><th></th></tr></thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={4} style={{ textAlign: "center", color: "var(--ink-2)", padding: "1rem" }}>No companies match.</td></tr>
            ) : filtered.map((c) => (
              <tr key={c.id}>
                <td>{c.company_name}</td><td>{c.name}</td><td>{c.email}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  <button className="btn btn-sm" onClick={() => setEditing(c)}>Edit</button>
                  <button className="btn btn-sm" style={{ marginLeft: 6 }} onClick={() => del(c.id)}>Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <CompanyEditModal
          ctx={ctx}
          company={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}
    </div>
  );
}

function CompanyEditModal({ ctx, company, onClose, onSaved }) {
  const [f, setF] = useState({
    name: company.name || "", email: company.email || "", password: "",
    companyName: company.company_name || "", description: company.description || "",
  });
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);
  const upd = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const save = async () => {
    setSaving(true); setMsg("");
    try {
      await apiFetch(`/admin/companies/${company.id}`, { token: ctx.token, method: "PUT", body: f });
      onSaved();
    } catch (e) { setMsg(e.message); }
    finally { setSaving(false); }
  };
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.55)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50, padding: 16 }}>
      <div className="panel" onClick={(e) => e.stopPropagation()} style={{ width: "min(560px,100%)", padding: "1.5rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h3 style={{ margin: 0 }}>Edit company</h3>
          <button className="btn btn-sm" onClick={onClose}>Close</button>
        </div>
        <div className="stack" style={{ gap: 10, marginTop: 12 }}>
          <WizardField label="Company name"><input value={f.companyName} onChange={(e) => upd("companyName", e.target.value)} /></WizardField>
          <div className="form-2col">
            <WizardField label="Contact name"><input value={f.name} onChange={(e) => upd("name", e.target.value)} /></WizardField>
            <WizardField label="Email"><input value={f.email} onChange={(e) => upd("email", e.target.value)} /></WizardField>
          </div>
          <WizardField label="Reset password (leave blank to keep)"><input value={f.password} onChange={(e) => upd("password", e.target.value)} /></WizardField>
          <WizardField label="Description"><textarea rows={3} value={f.description} onChange={(e) => upd("description", e.target.value)} /></WizardField>
          <div>
            <button className="btn btn-main" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
            {msg && <span className="error" style={{ marginLeft: 12 }}>{msg}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

function PlacementDeptManager({ ctx, isAdmin }) {
  const [list, setList] = useState([]);
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [msg, setMsg] = useState("");
  const [loadErr, setLoadErr] = useState("");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState(null);
  const reload = () => {
    setLoadErr("");
    apiFetch("/admin/placement-dept", { token: ctx.token })
      .then((r) => setList(r || []))
      .catch((e) => setLoadErr(e.message));
  };
  useEffect(reload, [ctx.token]);
  if (!isAdmin) return <p className="sub">Only admin can manage placement department users.</p>;

  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (!n) return list;
    return list.filter((u) => `${u.name || ""} ${u.email || ""}`.toLowerCase().includes(n));
  }, [list, q]);

  const add = async () => {
    setMsg("");
    try {
      await apiFetch("/admin/placement-dept", { token: ctx.token, method: "POST", body: form });
      setForm({ name: "", email: "", password: "" });
      reload();
    } catch (e) { setMsg(e.message); }
  };
  const del = async (id) => {
    if (!window.confirm("Remove this user?")) return;
    await apiFetch(`/admin/placement-dept/${id}`, { token: ctx.token, method: "DELETE" });
    reload();
  };
  return (
    <div className="stack" style={{ gap: "1rem" }}>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Add placement department user</h3>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr) auto", gap: 8 }}>
          <input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <input placeholder="Temp password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          <button className="btn btn-main" onClick={add}>Add</button>
        </div>
        {msg && <p className="error" style={{ marginBottom: 0 }}>{msg}</p>}
      </div>

      <div className="card">
        <input placeholder="Search name / email…" value={q} onChange={(e) => setQ(e.target.value)} />
        <p className="sub" style={{ margin: "8px 0 0" }}>{filtered.length} of {list.length}</p>
      </div>

      {loadErr && <p className="error">{loadErr}</p>}
      <div className="card" style={{ padding: 0, overflow: "hidden" }}>
        <table className="excel-table">
          <thead><tr><th>Name</th><th>Email</th><th></th></tr></thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={3} style={{ textAlign: "center", color: "var(--ink-2)", padding: "1rem" }}>No placement-dept users match.</td></tr>
            ) : filtered.map((u) => (
              <tr key={u.id}>
                <td>{u.name}</td><td>{u.email}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  <button className="btn btn-sm" onClick={() => setEditing(u)}>Edit</button>
                  <button className="btn btn-sm" style={{ marginLeft: 6 }} onClick={() => del(u.id)}>Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <PlacementDeptEditModal
          ctx={ctx}
          user={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}
    </div>
  );
}

function PlacementDeptEditModal({ ctx, user, onClose, onSaved }) {
  const [f, setF] = useState({ name: user.name || "", email: user.email || "", password: "" });
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);
  const upd = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const save = async () => {
    setSaving(true); setMsg("");
    try {
      await apiFetch(`/admin/placement-dept/${user.id}`, { token: ctx.token, method: "PUT", body: f });
      onSaved();
    } catch (e) { setMsg(e.message); }
    finally { setSaving(false); }
  };
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.55)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50, padding: 16 }}>
      <div className="panel" onClick={(e) => e.stopPropagation()} style={{ width: "min(480px,100%)", padding: "1.5rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h3 style={{ margin: 0 }}>Edit placement-dept user</h3>
          <button className="btn btn-sm" onClick={onClose}>Close</button>
        </div>
        <div className="stack" style={{ gap: 10, marginTop: 12 }}>
          <WizardField label="Name"><input value={f.name} onChange={(e) => upd("name", e.target.value)} /></WizardField>
          <WizardField label="Email"><input value={f.email} onChange={(e) => upd("email", e.target.value)} /></WizardField>
          <WizardField label="Reset password (leave blank to keep)"><input value={f.password} onChange={(e) => upd("password", e.target.value)} /></WizardField>
          <div>
            <button className="btn btn-main" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
            {msg && <span className="error" style={{ marginLeft: 12 }}>{msg}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

// --- New Job Wizard ---
function WizardField({ label, children }) {
  return (
    <div>
      <label className="eyebrow" style={{ display: "block", marginBottom: 4 }}>{label}</label>
      {children}
    </div>
  );
}

// Comma-separated text input + clickable suggestion chips backed by existing
// student data (facets). Click a chip to add/remove from the selected set; the
// underlying form value remains a CSV string so the API contract is unchanged.
function ChipMultiPicker({ options, selectedCsv, onChange, placeholder }) {
  const selected = (selectedCsv || "")
    .split(",").map((s) => s.trim()).filter(Boolean);
  const selectedSet = new Set(selected.map((s) => s.toLowerCase()));
  const toggle = (val) => {
    const exists = selectedSet.has(val.toLowerCase());
    const next = exists
      ? selected.filter((s) => s.toLowerCase() !== val.toLowerCase())
      : [...selected, val];
    onChange(next.join(", "));
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <input
        value={selectedCsv}
        placeholder={options.length ? "Comma-separated, or click chips below" : placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      {options.length > 0 ? (
        <div className="job-chip-row" style={{ flexWrap: "wrap", gap: 6 }}>
          {options.map((opt) => {
            const isOn = selectedSet.has(String(opt).toLowerCase());
            return (
              <button
                type="button"
                key={opt}
                className={`job-chip ${isOn ? "" : "job-chip-soft"}`}
                style={{ border: "none", cursor: "pointer", fontSize: 12 }}
                onClick={() => toggle(opt)}
              >
                {isOn ? "✓ " : ""}{opt}
              </button>
            );
          })}
        </div>
      ) : (
        <p className="sub" style={{ margin: 0, fontSize: 12 }}>{placeholder}</p>
      )}
    </div>
  );
}

function NewJobWizard({ ctx, onCreated, onCancel }) {
  const [step, setStep] = useState(1);
  const [companies, setCompanies] = useState([]);
  const [facets, setFacets] = useState({ branches: [], batches: [] });
  const [form, setForm] = useState({
    companyUserId: "", companyName: "", title: "", description: "", jdFull: "", location: "",
    ctcLpa: "", minCgpa: "", eligibleBranches: "", branchFilter: [], eligibleBatches: "",
    applyMode: "in_app", externalUrl: "", acceptedMessage: "",
    extraFields: [], stages: [{ order: 1, name: "Application", deadline: null, is_application: true }],
  });
  const [showConfirm, setShowConfirm] = useState(false);
  useEffect(() => {
    apiFetch("/admin/companies", { token: ctx.token }).then(setCompanies).catch(() => setCompanies([]));
    apiFetch("/placement/group-mail/facets", { token: ctx.token })
      .then((d) => setFacets({ branches: d.branches || [], batches: d.batches || [] }))
      .catch(() => setFacets({ branches: [], batches: [] }));
  }, [ctx.token]);
  const upd = (k, v) => setForm((prev) => ({ ...prev, [k]: v }));
  const updMany = (patch) => setForm((prev) => ({ ...prev, ...patch }));
  const addStage = () => upd("stages", [...form.stages,
    { order: form.stages.length + 1, name: "", deadline: null, is_application: false }]);
  const addField = () => upd("extraFields", [...form.extraFields,
    { key: `field_${form.extraFields.length + 1}`, label: "", type: "text", required: false, options: [] }]);
  const create = async () => {
    const r = await apiFetch("/placement/jobs", { token: ctx.token, method: "POST", body: form });
    if (window.confirm("Publish now? This will email all eligible students.")) {
      await apiFetch(`/placement/jobs/${r.id}/publish`, { token: ctx.token, method: "POST" });
    }
    onCreated();
  };
  const Field = WizardField;
  return (
    <div className="stack" style={{ gap: "1rem" }}>
      <div className="section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <h2 style={{ margin: 0 }}>New Job</h2>
          <p className="sub" style={{ margin: 0 }}>Step {step} of 4</p>
        </div>
        <button className="btn btn-sm" onClick={onCancel}>Cancel</button>
      </div>
      {step === 1 && (
        <div className="card">
          <div className="stack" style={{ gap: "0.75rem" }}>
            <Field label="Registered company (optional)">
              <select value={form.companyUserId} onChange={(e) => upd("companyUserId", e.target.value)}>
                <option value="">— None (use name below) —</option>
                {companies.map((c) => <option key={c.user_id || c.id} value={c.user_id || c.id}>{c.company_name || c.name}</option>)}
              </select>
            </Field>
            <Field label="Company name (if not registered)">
              <input value={form.companyName} placeholder="Type company name"
                disabled={!!form.companyUserId}
                onChange={(e) => upd("companyName", e.target.value)} />
            </Field>
            <Field label="Title"><input value={form.title} onChange={(e) => upd("title", e.target.value)} /></Field>
            <div className="form-2col">
              <Field label="Location"><input value={form.location} onChange={(e) => upd("location", e.target.value)} /></Field>
              <Field label="CTC (LPA)"><input value={form.ctcLpa} onChange={(e) => upd("ctcLpa", e.target.value)} /></Field>
            </div>
            <div className="form-2col">
              <Field label="Min CGPA"><input value={form.minCgpa} onChange={(e) => upd("minCgpa", e.target.value)} /></Field>
              <Field label="Eligible batches">
                <ChipMultiPicker
                  options={facets.batches}
                  selectedCsv={form.eligibleBatches}
                  onChange={(csv) => upd("eligibleBatches", csv)}
                  placeholder="No batches yet — type to add"
                />
              </Field>
            </div>
            <Field label="Eligible branches">
              <ChipMultiPicker
                options={facets.branches}
                selectedCsv={form.eligibleBranches}
                onChange={(csv) => updMany({
                  eligibleBranches: csv,
                  branchFilter: csv.split(",").map((s) => s.trim()).filter(Boolean),
                })}
                placeholder="No branches on file — type to add"
              />
            </Field>
            <Field label="Short description"><textarea rows={3} value={form.description} onChange={(e) => upd("description", e.target.value)} /></Field>
            <Field label="Full JD (used in email blast)"><textarea rows={6} value={form.jdFull} onChange={(e) => upd("jdFull", e.target.value)} /></Field>
            <Field label="Apply mode">
              <select value={form.applyMode} onChange={(e) => upd("applyMode", e.target.value)}>
                <option value="in_app">Apply in-app</option><option value="external">External website</option>
              </select>
            </Field>
            {form.applyMode === "external" &&
              <Field label="External URL"><input value={form.externalUrl} onChange={(e) => upd("externalUrl", e.target.value)} /></Field>}
          </div>
        </div>
      )}
      {step === 2 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Extra fields</h3>
          <div className="stack" style={{ gap: "0.5rem" }}>
            {form.extraFields.map((f, i) => (
              <div key={i} style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <input placeholder="Label" value={f.label} style={{ flex: 1, minWidth: 160 }}
                  onChange={(e) => { const a = [...form.extraFields]; a[i].label = e.target.value; upd("extraFields", a); }} />
                <select value={f.type} style={{ width: 120 }}
                  onChange={(e) => { const a = [...form.extraFields]; a[i].type = e.target.value; upd("extraFields", a); }}>
                  <option value="text">text</option><option value="textarea">textarea</option>
                  <option value="number">number</option><option value="dropdown">dropdown</option>
                </select>
                {f.type === "dropdown" &&
                  <input placeholder="Options (comma)" value={(f.options || []).join(",")} style={{ flex: 1, minWidth: 200 }}
                    onChange={(e) => { const a = [...form.extraFields]; a[i].options = e.target.value.split(",").map(s => s.trim()); upd("extraFields", a); }} />}
                <label className="sub" style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <input type="checkbox" checked={f.required}
                    onChange={(e) => { const a = [...form.extraFields]; a[i].required = e.target.checked; upd("extraFields", a); }} /> required
                </label>
              </div>
            ))}
            <div><button className="btn btn-sm" onClick={addField}>+ Add field</button></div>
          </div>
        </div>
      )}
      {step === 3 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Hiring stages <span className="sub">(Application is locked)</span></h3>
          <div className="stack" style={{ gap: "0.5rem" }}>
            {form.stages.map((s, i) => (
              <div key={i} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span className="eyebrow" style={{ width: 30 }}>{s.order}.</span>
                <input placeholder="Stage name" value={s.name} disabled={s.is_application} style={{ flex: 1 }}
                  onChange={(e) => { const a = [...form.stages]; a[i].name = e.target.value; upd("stages", a); }} />
                <input type="datetime-local" value={s.deadline || ""} style={{ width: 220 }}
                  onChange={(e) => { const a = [...form.stages]; a[i].deadline = e.target.value; upd("stages", a); }} />
              </div>
            ))}
            <div><button className="btn btn-sm" onClick={addStage}>+ Add stage</button></div>
          </div>
        </div>
      )}
      {step === 4 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Final touches</h3>
          <Field label="Optional accepted-student message">
            <textarea rows={4} value={form.acceptedMessage} onChange={(e) => upd("acceptedMessage", e.target.value)} />
          </Field>
        </div>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        {step > 1 && <button className="btn btn-sm" onClick={() => setStep(step - 1)}>Back</button>}
        {step < 4 && <button className="btn btn-main" onClick={() => setStep(step + 1)}>Next</button>}
        {step === 4 && <button className="btn btn-main" onClick={() => setShowConfirm(true)}>Review &amp; publish</button>}
      </div>
      {showConfirm && (
        <div className="card" style={{ borderColor: "var(--brand)", borderWidth: 2, borderStyle: "solid" }}>
          <h3 style={{ marginTop: 0 }}>Confirm</h3>
          <pre style={{ whiteSpace: "pre-wrap", fontSize: 12, color: "var(--ink-2)", maxHeight: 280, overflow: "auto" }}>
            {JSON.stringify(form, null, 2)}
          </pre>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-main" onClick={create}>Confirm &amp; create</button>
            <button className="btn btn-sm" onClick={() => setShowConfirm(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

// --- Group Mail ---
function GroupMail({ ctx }) {
  const [filters, setFilters] = useState({
    branch: "", batch: "", minCgpa: "", maxCgpa: "", status: "",
    company: "", jobId: "", stageOrder: "",
  });
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [preview, setPreview] = useState(null);
  const [facets, setFacets] = useState({ branches: [], batches: [], companies: [], jobs: [] });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const upd = (k, v) => setFilters((f) => ({ ...f, [k]: v, ...(k === "company" ? { jobId: "", stageOrder: "" } : {}), ...(k === "jobId" ? { stageOrder: "" } : {}) }));

  useEffect(() => {
    apiFetch("/placement/group-mail/facets", { token: ctx.token })
      .then((d) => setFacets(d || { branches: [], batches: [], companies: [], jobs: [] }))
      .catch((e) => setErr(e.message));
  }, [ctx.token]);

  // Jobs filtered to the chosen company (if any)
  const jobsForCompany = filters.company
    ? facets.jobs.filter((j) => j.company_name === filters.company)
    : facets.jobs;
  const stagesForJob = (() => {
    const j = facets.jobs.find((x) => String(x.id) === String(filters.jobId));
    return Array.isArray(j?.stages) ? j.stages : [];
  })();

  const doPreview = async () => {
    setBusy(true); setErr("");
    try {
      const r = await apiFetch("/placement/group-mail", { token: ctx.token, method: "POST", body: filters });
      setPreview(r);
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };
  const doSend = async () => {
    if (!subject) return alert("subject required");
    if (!body) return alert("body required");
    setBusy(true); setErr("");
    try {
      const r = await apiFetch("/placement/group-mail",
        { token: ctx.token, method: "POST", body: { ...filters, subject, html: body } });
      alert(`Sent to ${r.sent ?? 0} recipients`);
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };
  return (
    <div className="stack" style={{ gap: "1rem" }}>
      <div className="section-head"><h2 style={{ margin: 0 }}>Group Mail</h2></div>
      {err && <p className="error">{err}</p>}
      <div className="card">
        <div className="stack" style={{ gap: "0.75rem" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
            <select value={filters.branch} onChange={(e) => upd("branch", e.target.value)}>
              <option value="">— Branch —</option>
              {facets.branches.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
            <select value={filters.batch} onChange={(e) => upd("batch", e.target.value)}>
              <option value="">— Batch —</option>
              {facets.batches.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
            <select value={filters.status} onChange={(e) => upd("status", e.target.value)}>
              <option value="">— Status —</option>
              <option value="placed">placed</option>
              <option value="unplaced">unplaced</option>
            </select>
            <input placeholder="Min CGPA" value={filters.minCgpa} onChange={(e) => upd("minCgpa", e.target.value)} />
            <input placeholder="Max CGPA" value={filters.maxCgpa} onChange={(e) => upd("maxCgpa", e.target.value)} />
            <select value={filters.company} onChange={(e) => upd("company", e.target.value)}>
              <option value="">— Company —</option>
              {facets.companies.map((c) => <option key={c.user_id} value={c.company_name}>{c.company_name}</option>)}
            </select>
          </div>
          {filters.company && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <select value={filters.jobId} onChange={(e) => upd("jobId", e.target.value)}>
                <option value="">— All jobs at {filters.company} —</option>
                {jobsForCompany.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
              </select>
              <select value={filters.stageOrder} onChange={(e) => upd("stageOrder", e.target.value)} disabled={!filters.jobId}>
                <option value="">— All stages —</option>
                {stagesForJob.map((s) => <option key={s.order} value={s.order}>{s.order}. {s.name}</option>)}
              </select>
            </div>
          )}
          <div>
            <button className="btn btn-sm" onClick={doPreview} disabled={busy}>Preview count</button>
            {preview && <span className="sub" style={{ marginLeft: 12 }}>{preview.preview} recipients</span>}
          </div>
          <input placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
          <textarea rows={8} placeholder="HTML body" value={body} onChange={(e) => setBody(e.target.value)} />
          <div><button className="btn btn-main" onClick={doSend} disabled={busy}>Send</button></div>
        </div>
      </div>
    </div>
  );
}

// --- Settings ---
function Settings({ ctx }) {
  const [bands, setBands] = useState([]);
  const [settings, setSettings] = useState({});
  const [stale, setStale] = useState("");
  const [weekly, setWeekly] = useState("");
  const [savedMsg, setSavedMsg] = useState("");
  const [gmail, setGmail] = useState({ connected: false });

  const reload = () => {
    apiFetch("/settings/bands", { token: ctx.token }).then(setBands).catch(() => {});
    apiFetch("/settings", { token: ctx.token }).then((s) => {
      setSettings(s || {});
      setStale(String(s?.stale_threshold_days ?? 10));
      setWeekly(String(s?.weekly_report_day ?? 0));
    }).catch(() => {});
    apiFetch("/auth/gmail/status", { token: ctx.token }).then(setGmail).catch(() => {});
  };
  useEffect(reload, [ctx.token]);

  const saveBand = async (b) => {
    if (b.id) await apiFetch(`/settings/bands/${b.id}`, { token: ctx.token, method: "PUT", body: b });
    else await apiFetch("/settings/bands", { token: ctx.token, method: "POST", body: b });
    reload();
  };
  const addBand = () => setBands([...bands, { band_name: "", min_cgpa: 0, cgpa_tolerance: 0.5, min_ctc: 0, max_ctc: null, offers_allowed: 1 }]);
  const saveOther = async () => {
    setSavedMsg("");
    try {
      await apiFetch(`/settings/stale_threshold_days`, { token: ctx.token, method: "PUT", body: { value: Number(stale) || 0 } });
      await apiFetch(`/settings/weekly_report_day`, { token: ctx.token, method: "PUT", body: { value: Number(weekly) || 0 } });
      setSavedMsg("Saved.");
      reload();
    } catch (e) { setSavedMsg(e.message); }
  };
  const [gmailErr, setGmailErr] = useState("");
  const connectGmail = async () => {
    setGmailErr("");
    try {
      const r = await apiFetch("/auth/gmail/start", { token: ctx.token });
      if (r.url) window.open(r.url, "_blank");
      else setGmailErr("Backend did not return an OAuth URL.");
    } catch (e) { setGmailErr(e.message); }
  };

  return (
    <div className="stack" style={{ gap: "1rem" }}>
      <div className="section-head"><h2 style={{ margin: 0 }}>Settings</h2></div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Gmail OAuth</h3>
        <p className="sub" style={{ margin: "0 0 0.5rem" }}>
          {gmail.connected ? `Connected as ${gmail.email}` : "Not connected"}
        </p>
        <button className="btn btn-main" onClick={connectGmail}>
          {gmail.connected ? "Reconnect Gmail" : "Connect Gmail"}
        </button>
        {gmailErr && <p className="error" style={{ marginTop: 8, marginBottom: 0 }}>{gmailErr}</p>}
      </div>

      <div className="card" style={{ padding: 0, overflow: "hidden" }}>
        <div style={{ padding: "1rem 1rem 0.5rem" }}>
          <h3 style={{ margin: 0 }}>Placement bands</h3>
        </div>
        <table className="excel-table">
          <thead><tr><th>Name</th><th>Min CGPA</th><th>±tol</th><th>Min CTC</th><th>Max CTC</th><th>Offers</th><th></th></tr></thead>
          <tbody>
            {bands.map((b, i) => (
              <tr key={b.id ?? `new-${i}`}>
                {["band_name", "min_cgpa", "cgpa_tolerance", "min_ctc", "max_ctc", "offers_allowed"].map((k) => (
                  <td key={k}>
                    <input value={b[k] ?? ""} style={{ width: "100%", minWidth: 80 }}
                      onChange={(e) => { const c = [...bands]; c[i][k] = e.target.value; setBands(c); }} />
                  </td>
                ))}
                <td><button className="btn btn-sm" onClick={() => saveBand(b)}>Save</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ padding: "0.75rem 1rem" }}>
          <button className="btn btn-sm" onClick={addBand}>+ Add band</button>
        </div>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Other settings</h3>
        <div className="stack" style={{ gap: "0.75rem" }}>
          <div className="form-2col">
            <div>
              <label className="eyebrow" style={{ display: "block", marginBottom: 4 }}>Stale threshold (days)</label>
              <input type="number" value={stale} onChange={(e) => setStale(e.target.value)} />
            </div>
            <div>
              <label className="eyebrow" style={{ display: "block", marginBottom: 4 }}>Weekly report day (0=Sun … 6=Sat)</label>
              <input type="number" value={weekly} onChange={(e) => setWeekly(e.target.value)} />
            </div>
          </div>
          <div>
            <button className="btn btn-main" onClick={saveOther}>Save other settings</button>
            {savedMsg && <span className={savedMsg === "Saved." ? "sub" : "error"} style={{ marginLeft: 12 }}>{savedMsg}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

// --- Bulk Upload ---
function BulkUpload({ ctx }) {
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState(null);
  const fileChange = (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    const r = new FileReader(); r.onload = () => setCsv(String(r.result || "")); r.readAsText(f);
  };
  const upload = async () => {
    const r = await apiFetch("/admin/students/bulk-csv", { token: ctx.token, method: "POST", body: { csv } });
    setResult(r);
  };
  return (
    <div className="stack" style={{ gap: "1rem" }}>
      <div className="section-head"><h2 style={{ margin: 0 }}>Bulk Student Upload</h2></div>
      <div className="card">
        <p className="sub" style={{ marginTop: 0 }}>
          Google Sheets CSV with columns: <code>usn, name, email, branch, batch, cgpa, tenth_percent, twelfth_percent, skills, certifications, resume_link</code>
        </p>
        <div className="stack" style={{ gap: "0.75rem" }}>
          <input type="file" accept=".csv,text/csv" onChange={fileChange} />
          <textarea rows={10} placeholder="Paste CSV here…" value={csv} onChange={(e) => setCsv(e.target.value)} />
          <div><button className="btn btn-main" onClick={upload} disabled={!csv}>Upload</button></div>
        </div>
      </div>
      {result && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Result</h3>
          <pre style={{ whiteSpace: "pre-wrap", fontSize: 12, color: "var(--ink-2)", margin: 0 }}>
            {JSON.stringify(result, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}
