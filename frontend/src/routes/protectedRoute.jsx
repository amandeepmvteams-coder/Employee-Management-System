import { Navigate, Outlet } from "react-router-dom";
import { jwtDecode } from "jwt-decode";

const getStoredUser = () => {
  try {
    const raw = localStorage.getItem("user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

// Returns true when the stored token decodes and has not expired.
const hasValidToken = () => {
  const token = localStorage.getItem("token");
  if (!token) return false;
  try {
    const { exp } = jwtDecode(token);
    return !exp || exp * 1000 > Date.now();
  } catch {
    return false;
  }
};

const ProtectedRoute = () => {
  const isValid = hasValidToken() && Boolean(getStoredUser());

  if (!isValid) {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    return <Navigate to="/login" replace />;
  }

  return <Outlet />;
};

export default ProtectedRoute;
