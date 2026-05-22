import { useState } from "react";
import { apiFetch } from "../api";

// Public, no-auth feedback form linked from the placement portal. Seniors land
// here via a shareable URL (/feedback) and submit ratings + free-text on the
// placement process and the portal application itself.
export default function PublicFeedbackPage() {
  const [form, setForm] = useState({
    authorName: "",
    email: "",
    batch: "",
    company: "",
    placementRating: 0,
    appRating: 0,
    placementFeedback: "",
    appFeedback: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  function update(patch) {
    setForm((f) => ({ ...f, ...patch }));
  }

  async function submit(e) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await apiFetch("/public/feedback", { method: "POST", body: form });
      setDone(true);
    } catch (err) {
      setError(err.message || "Could not submit feedback.");
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <div style={wrap}>
        <div style={card}>
          <h1 style={{ marginTop: 0 }}>Thanks!</h1>
          <p style={{ color: "#555" }}>
            Your feedback has been recorded. The placement office reviews these
            regularly to improve both the placement process and this portal.
          </p>
          <button className="btn btn-main" onClick={() => { setDone(false); setForm({ authorName: "", email: "", batch: "", company: "", placementRating: 0, appRating: 0, placementFeedback: "", appFeedback: "" }); }}>
            Submit another response
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={wrap}>
      <div style={card}>
        <p style={{ textTransform: "uppercase", letterSpacing: "0.08em", color: "#6b7280", fontSize: "0.75rem", margin: 0 }}>
          Placement Cell · Public Feedback
        </p>
        <h1 style={{ margin: "0.25rem 0 0.5rem 0" }}>Tell us how it went</h1>
        <p style={{ color: "#555", marginTop: 0 }}>
          For seniors and alumni: share your honest feedback on the placement
          process and the portal you used. No account needed.
        </p>

        <form onSubmit={submit} style={{ display: "grid", gap: "1rem", marginTop: "1rem" }}>
          <div style={grid2}>
            <label style={lab}>
              Your Name *
              <input value={form.authorName} onChange={(e) => update({ authorName: e.target.value })} required />
            </label>
            <label style={lab}>
              Email (optional)
              <input type="email" value={form.email} onChange={(e) => update({ email: e.target.value })} />
            </label>
          </div>
          <div style={grid2}>
            <label style={lab}>
              Batch
              <input placeholder="e.g. 2025" value={form.batch} onChange={(e) => update({ batch: e.target.value })} />
            </label>
            <label style={lab}>
              Placed at (optional)
              <input value={form.company} onChange={(e) => update({ company: e.target.value })} />
            </label>
          </div>

          <Section title="Placement Process">
            <Rating value={form.placementRating} onChange={(v) => update({ placementRating: v })} />
            <textarea
              rows={4}
              placeholder="What worked? What didn't? What should the placement office do differently?"
              value={form.placementFeedback}
              onChange={(e) => update({ placementFeedback: e.target.value })}
            />
          </Section>

          <Section title="The Application / Portal">
            <Rating value={form.appRating} onChange={(v) => update({ appRating: v })} />
            <textarea
              rows={4}
              placeholder="Bugs, confusing screens, missing features, things that delighted you…"
              value={form.appFeedback}
              onChange={(e) => update({ appFeedback: e.target.value })}
            />
          </Section>

          {error && <p style={{ color: "#b91c1c" }}>{error}</p>}
          <button className="btn btn-main" disabled={submitting}>
            {submitting ? "Submitting…" : "Submit Feedback"}
          </button>
        </form>
      </div>
    </div>
  );
}

function Section({ title, children }) {
  return (
    <div style={{ background: "#f9fafb", border: "1px solid #e5e7eb", borderRadius: 10, padding: "1rem", display: "grid", gap: "0.75rem" }}>
      <h3 style={{ margin: 0 }}>{title}</h3>
      {children}
    </div>
  );
}

function Rating({ value, onChange }) {
  const [hover, setHover] = useState(0);
  const labels = ["Tap a star", "Poor", "Fair", "Good", "Very Good", "Excellent"];
  const shown = hover || value || 0;
  return (
    <div style={{ display: "flex", gap: "0.6rem", alignItems: "center", flexWrap: "wrap" }}>
      <span style={{ color: "#374151", fontSize: "0.9rem", fontWeight: 600 }}>Your Rating:</span>
      <div onMouseLeave={() => setHover(0)} style={{ display: "flex", gap: "0.15rem" }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            type="button"
            key={n}
            onClick={() => onChange(n)}
            onMouseEnter={() => setHover(n)}
            style={{
              background: "none", border: "none", cursor: "pointer", padding: "0 2px",
              fontSize: "1.85rem", lineHeight: 1,
              color: n <= shown ? "#f59e0b" : "#d1d5db",
              transition: "color 80ms ease, transform 80ms ease",
              transform: n === hover ? "scale(1.15)" : "scale(1)",
            }}
            aria-label={`${n} star${n > 1 ? "s" : ""}`}
          >
            ★
          </button>
        ))}
      </div>
      <span style={{ color: "#6b7280", fontSize: "0.85rem" }}>
        {labels[shown] || labels[0]}{value ? ` (${value}/5)` : ""}
      </span>
    </div>
  );
}

const wrap = {
  minHeight: "100vh",
  background: "linear-gradient(135deg, #eef2ff, #faf5ff)",
  padding: "2.5rem 1rem",
  display: "flex",
  justifyContent: "center",
};
const card = {
  width: "100%",
  maxWidth: 720,
  background: "#fff",
  border: "1px solid #e5e7eb",
  borderRadius: 14,
  padding: "1.75rem 1.75rem 2rem",
  boxShadow: "0 12px 40px rgba(0,0,0,0.06)",
};
const grid2 = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" };
const lab = { display: "grid", gap: "0.35rem", fontSize: "0.85rem", color: "#374151" };
