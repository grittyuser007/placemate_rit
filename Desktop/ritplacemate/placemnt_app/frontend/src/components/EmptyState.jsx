export default function EmptyState({ title, subtitle }) {
  return (
    <div className="empty-state">
      <div style={{
        width: 44,
        height: 44,
        borderRadius: "50%",
        background: "var(--bg)",
        border: "1.5px solid var(--stroke)",
        display: "grid",
        placeItems: "center",
        fontSize: "1.25rem",
        marginBottom: "0.25rem",
      }}>
        📭
      </div>
      <h4 style={{ fontSize: "0.9375rem", color: "var(--ink)" }}>{title}</h4>
      <p>{subtitle}</p>
    </div>
  );
}
