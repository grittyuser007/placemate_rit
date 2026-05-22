export default function HeaderBar({ user, onLogout }) {
  const initials = (user.name || "?")
    .split(" ")
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

  return (
    <header className="topbar">
      {/* Logo icon */}
      <div className="brand-badge" title="Placemate">PM</div>

      {/* Right: user avatar + logout */}
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
        <div title={user.name} style={{
          width: 32,
          height: 32,
          borderRadius: "50%",
          background: "linear-gradient(135deg, #EFF6FF, #DBEAFE)",
          border: "1.5px solid #BFDBFE",
          display: "grid",
          placeItems: "center",
          fontSize: "0.75rem",
          fontWeight: 700,
          color: "var(--brand)",
          flexShrink: 0,
          cursor: "default",
        }}>
          {initials}
        </div>

        <button
          className="btn btn-sm"
          onClick={onLogout}
          title="Sign out"
          style={{ display: "flex", alignItems: "center", gap: "0.375rem" }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
            <polyline points="16 17 21 12 16 7" />
            <line x1="21" y1="12" x2="9" y2="12" />
          </svg>
          Sign out
        </button>
      </div>
    </header>
  );
}
