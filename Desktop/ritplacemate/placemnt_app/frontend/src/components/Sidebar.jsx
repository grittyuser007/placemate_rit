import { useState } from "react";

export default function Sidebar({ label, user, onLogout, children }) {
  const [open, setOpen] = useState(true);

  const initials = (user?.name || "?")
    .split(" ")
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

  return (
    <aside className={`sidebar-wrap${open ? "" : " sidebar-collapsed"}`}>
      {/* Top: logo + toggle */}
      <div className="sidebar-header">
        <div className="brand-badge" title="Placemate">PM</div>
        {open && <span className="sidebar-brand-name">Placemate</span>}
        <button
          type="button"
          className="sidebar-toggle"
          onClick={() => setOpen((o) => !o)}
          title={open ? "Collapse" : "Expand"}
          aria-expanded={open}
          aria-label={open ? "Collapse sidebar" : "Expand sidebar"}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
            style={{ transition: "transform 0.2s", transform: open ? "rotate(0deg)" : "rotate(180deg)" }}>
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
      </div>

      {/* Nav label */}
      {open && label && (
        <div className="menu-head">
          <p className="eyebrow">{label}</p>
        </div>
      )}

      {/* Nav items */}
      <nav className="sidebar-nav">{children}</nav>

      {/* Bottom: user + logout */}
      <div className="sidebar-footer">
        <div className="sidebar-user">
          <div className="sidebar-avatar" title={user?.name}>{initials}</div>
          {open && (
            <div className="sidebar-user-info">
              <span className="sidebar-user-name">{user?.name}</span>
              <span className="sidebar-user-role">{user?.role}</span>
            </div>
          )}
        </div>
        {open && (
          <button className="btn btn-sm sidebar-logout" onClick={onLogout} title="Sign out">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
          </button>
        )}
      </div>
    </aside>
  );
}
