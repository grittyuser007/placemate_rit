import { useState } from "react";
import { apiFetch } from "../api";

export default function AuthPage({ onLogin }) {
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("student");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // Set after login when the user was created by an admin and hasn't picked
  // their own password yet. While this is non-null we render a forced-change
  // screen instead of completing onLogin().
  const [pendingLogin, setPendingLogin] = useState(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  async function submit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const path = isRegister ? "/auth/register" : "/auth/login";
      const body = isRegister ? { email, password, name, role } : { email, password };
      const data = await apiFetch(path, { method: "POST", body });
      if (data.must_change_password) {
        setPendingLogin(data);
        return;
      }
      onLogin(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function changePassword(e) {
    e.preventDefault();
    setError("");
    if (newPassword.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      await apiFetch("/auth/change-password", {
        token: pendingLogin.token,
        method: "POST",
        body: { newPassword },
      });
      onLogin(pendingLogin);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-orb auth-orb-a" />
      <div className="auth-orb auth-orb-b" />
      <div className="auth-shell panel">
        <section className="auth-showcase">
          <p className="eyebrow">Placemate Platform</p>
          <h1>Make placement coordination feel effortless.</h1>
          <p className="sub">
            One workspace for students, recruiters, and placement officers to collaborate, track progress, and ship better hiring outcomes.
          </p>
          <div className="auth-points">
            <p>Role-based dashboards for every stakeholder</p>
            <p>Resume-first profile workflows that save time</p>
            <p>Transparent shortlists, interview updates, and results</p>
          </div>
        </section>

        {pendingLogin ? (
          <section className="auth-card">
            <p className="eyebrow">Set Your Password</p>
            <h2>One last step</h2>
            <p className="sub">
              Your account was created by the placement office. Please choose a new password before continuing.
            </p>
            <form onSubmit={changePassword} className="auth-form">
              <label>
                New Password
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  minLength={6}
                  placeholder="At least 6 characters"
                  autoComplete="new-password"
                />
              </label>
              <label>
                Confirm Password
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={6}
                  autoComplete="new-password"
                />
              </label>
              {error && <p className="error">{error}</p>}
              <button type="submit" className="btn btn-main" disabled={loading}>
                {loading ? "Saving..." : "Save & Continue"}
              </button>
            </form>
          </section>
        ) : (
        <section className="auth-card">
          <div className="auth-mode" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              className={`auth-mode-btn ${!isRegister ? "active" : ""}`}
              onClick={() => setIsRegister(false)}
            >
              Sign In
            </button>
            <button
              type="button"
              className={`auth-mode-btn ${isRegister ? "active" : ""}`}
              onClick={() => setIsRegister(true)}
            >
              Register
            </button>
          </div>

          <p className="eyebrow">{isRegister ? "Create Access" : "Welcome Back"}</p>
          <h2>{isRegister ? "Create your account" : "Welcome back"}</h2>
          <p className="sub">Use your institutional email to continue securely.</p>

          <form onSubmit={submit} className="auth-form">
            {isRegister && (
              <label>
                Full Name
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  placeholder="Enter your full name"
                  autoComplete="name"
                />
              </label>
            )}
            <label>
              Email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder="you@college.edu"
                autoComplete="email"
              />
            </label>
            <label>
              Password
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                placeholder={isRegister ? "Create a secure password" : "Enter your password"}
                autoComplete={isRegister ? "new-password" : "current-password"}
              />
            </label>
            {isRegister && (
              <label>
                Role
                <select value={role} onChange={(e) => setRole(e.target.value)}>
                  <option value="student">Student</option>
                  <option value="company">Company</option>
                  <option value="admin">Placement Admin</option>
                  <option value="placement_dept">Placement Department</option>
                </select>
              </label>
            )}
            {isRegister && <p className="auth-note">Tip: choose the role that matches your portal access.</p>}
            {error && <p className="error">{error}</p>}
            <button type="submit" className="btn btn-main" disabled={loading}>
              {loading ? "Please wait..." : isRegister ? "Create Account" : "Login"}
            </button>
          </form>

          <button className="link-btn auth-switch-link" onClick={() => setIsRegister((s) => !s)}>
            {isRegister ? "Already have an account? Login" : "Need an account? Register"}
          </button>
        </section>
        )}
      </div>
    </div>
  );
}
