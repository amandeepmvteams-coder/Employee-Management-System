import { Navigate, Outlet } from "react-router-dom";

const getStoredRole = () => {
  try {
    const raw = localStorage.getItem("user");
    return raw ? (JSON.parse(raw)?.role ?? null) : null;
  } catch {
    return null;
  }
};

const RoleProtectedRoute = ({ allowedRoles = [] }) => {
  const role = getStoredRole();
  if (!role) {
    return <Navigate to="/login" replace />;
  }
  if (!allowedRoles.includes(role)) {
    return <Navigate to="/taskManagement" replace />;
  }
  return <Outlet />;
};

export default RoleProtectedRoute;
