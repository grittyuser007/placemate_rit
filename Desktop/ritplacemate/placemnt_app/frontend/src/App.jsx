import { useMemo, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import AuthPage from "./pages/AuthPage";
import StudentPage from "./pages/StudentPage";
import StudentOverhaulPanel from "./pages/StudentOverhaulPanel";
import CompanyPage from "./pages/CompanyPage";
import CompanyOverhaulPanel from "./pages/CompanyOverhaulPanel";
import PlacementPage from "./pages/PlacementPage";
import PlacementOverhaulPanel from "./pages/PlacementOverhaulPanel";
import PublicFeedbackPage from "./pages/PublicFeedbackPage";

function useAuth() {
  const [token, setToken] = useState(localStorage.getItem("placemate_token") || "");
  const [user, setUser] = useState(() => {
    const raw = localStorage.getItem("placemate_user");
    return raw ? JSON.parse(raw) : null;
  });

  const login = (payload) => {
    localStorage.setItem("placemate_token", payload.token);
    localStorage.setItem("placemate_user", JSON.stringify(payload.user));
    setToken(payload.token);
    setUser(payload.user);
  };

  const logout = () => {
    localStorage.removeItem("placemate_token");
    localStorage.removeItem("placemate_user");
    setToken("");
    setUser(null);
  };

  const updateUser = (patch) => {
    setUser((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...patch };
      localStorage.setItem("placemate_user", JSON.stringify(next));
      return next;
    });
  };

  return { token, user, login, logout, updateUser };
}

export default function App() {
  const { token, user, login, logout, updateUser } = useAuth();
  const rolePath = useMemo(() => {
    if (!user) return "/";
    if (user.role === "student") return "/student";
    if (user.role === "company") return "/company";
    if (user.role === "placement_dept") return "/placement";
    return "/placement";
  }, [user]);

  function handleLogin(payload) {
    login(payload);
  }

  function ProtectedRole({ allowedRole, children }) {
    if (!token || !user) return <Navigate to="/" replace />;
    const allowed = Array.isArray(allowedRole) ? allowedRole : [allowedRole];
    if (!allowed.includes(user.role)) return <Navigate to={rolePath} replace />;
    return children;
  }

  return (
    <Routes>
      <Route
        path="/"
        element={
          token && user ? <Navigate to={rolePath} replace /> : <AuthPage onLogin={handleLogin} />
        }
      />

      <Route
        path="/student"
        element={
          <ProtectedRole allowedRole="student">
            <StudentOverhaulPanel token={token} user={user} onLogout={logout} />
          </ProtectedRole>
        }
      />

      <Route
        path="/student-legacy"
        element={
          <ProtectedRole allowedRole="student">
            <StudentPage token={token} user={user} onLogout={logout} />
          </ProtectedRole>
        }
      />

      <Route
        path="/company"
        element={
          <ProtectedRole allowedRole="company">
            <CompanyOverhaulPanel token={token} user={user} onLogout={logout} onUserUpdate={updateUser} />
          </ProtectedRole>
        }
      />

      <Route
        path="/company-legacy"
        element={
          <ProtectedRole allowedRole="company">
            <CompanyPage token={token} user={user} onLogout={logout} onUserUpdate={updateUser} />
          </ProtectedRole>
        }
      />

      <Route
        path="/placement"
        element={
          <ProtectedRole allowedRole={["admin", "placement_dept"]}>
            <PlacementOverhaulPanel token={token} user={user} onLogout={logout} />
          </ProtectedRole>
        }
      />

      <Route
        path="/placement-legacy"
        element={
          <ProtectedRole allowedRole={["admin", "placement_dept"]}>
            <PlacementPage token={token} user={user} onLogout={logout} />
          </ProtectedRole>
        }
      />

      <Route path="/feedback" element={<PublicFeedbackPage />} />
      <Route path="/admin" element={<Navigate to="/placement" replace />} />
      <Route path="*" element={<Navigate to={token && user ? rolePath : "/"} replace />} />
    </Routes>
  );
}
