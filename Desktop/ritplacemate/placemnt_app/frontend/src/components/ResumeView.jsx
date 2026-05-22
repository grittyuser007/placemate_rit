function groupBySection(fields) {
  const groups = {};
  for (const f of fields) {
    if (!groups[f.section]) groups[f.section] = [];
    groups[f.section].push(f);
  }
  return groups;
}

function buildPrintHTML(fields, profileData) {
  const sections = groupBySection(fields.filter((f) => f.active !== false));
  let sectionsHTML = "";
  for (const [section, sFields] of Object.entries(sections)) {
    const rows = sFields
      .filter((f) => profileData[f.field_key] != null && String(profileData[f.field_key]).trim() !== "")
      .map(
        (f) =>
          `<div style="margin-bottom:7px"><span style="font-weight:600;color:#1a3558;min-width:140px;display:inline-block">${f.field_label}:</span><span style="white-space:pre-wrap;color:#333"> ${profileData[f.field_key]}</span></div>`
      )
      .join("");
    if (!rows) continue;
    sectionsHTML += `<div style="margin-bottom:20px"><div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:#0f766e;border-bottom:1px solid #cce7e4;padding-bottom:4px;margin-bottom:10px">${section}</div>${rows}</div>`;
  }
  const phone = profileData.phone ? ` &nbsp;&middot;&nbsp; ${profileData.phone}` : "";
  return `<!DOCTYPE html><html><head><title>Resume \u2013 ${profileData.name || ""}</title><style>*{box-sizing:border-box}body{font-family:Calibri,Arial,sans-serif;margin:0;padding:30px 50px;background:#fff;color:#1a1a1a;font-size:14px}@media print{@page{size:A4;margin:15mm 20mm}}</style></head><body><div style="font-size:28px;font-weight:700;color:#0f766e;margin-bottom:4px">${profileData.name || ""}</div><div style="color:#555;font-size:14px;margin-bottom:22px;padding-bottom:10px;border-bottom:2px solid #0f766e">${profileData.email || ""}${phone}</div>${sectionsHTML}</body></html>`;
}

export default function ResumeView({ fields = [], profileData = {} }) {
  const sections = groupBySection(fields.filter((f) => f.active !== false));

  function downloadPDF() {
    const win = window.open("", "_blank");
    win.document.write(buildPrintHTML(fields, profileData));
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 400);
  }

  const hasData = fields.some(
    (f) => profileData[f.field_key] != null && String(profileData[f.field_key]).trim() !== ""
  );

  return (
    <div className="stack">
      <div className="section-head">
        <h3>Resume Preview</h3>
        <button className="btn btn-main" onClick={downloadPDF} disabled={!hasData}>
          &#8595; Download PDF
        </button>
      </div>
      {!hasData && <p className="sub">Complete your profile to see the resume preview.</p>}
      {hasData && (
        <div className="resume-preview">
          <div className="resume-header">
            <div className="resume-name">{profileData.name || <span className="cell-empty">—</span>}</div>
            <p className="resume-contact">
              {profileData.email}
              {profileData.phone && <> &nbsp;·&nbsp; {profileData.phone}</>}
            </p>
          </div>
          {Object.entries(sections).map(([section, sFields]) => {
            const filled = sFields.filter(
              (f) => profileData[f.field_key] != null && String(profileData[f.field_key]).trim() !== ""
            );
            if (!filled.length) return null;
            return (
              <div key={section} className="resume-section">
                <p className="resume-section-title">{section}</p>
                {filled.map((f) => (
                  <div key={f.field_key} className="resume-field">
                    <span className="resume-field-label">{f.field_label}</span>
                    <span className="resume-field-value">{profileData[f.field_key]}</span>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
