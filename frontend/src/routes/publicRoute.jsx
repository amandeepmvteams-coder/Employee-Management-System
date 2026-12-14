import { Navigate, Outlet } from "react-router-dom";
import { jwtDecode } from "jwt-decode";

const isLoggedIn = () => {
  const token = localStorage.getItem("token");
  if (!token || !localStorage.getItem("user")) return false;
  try {
    const { exp } = jwtDecode(token);
    return !exp || exp * 1000 > Date.now();
  } catch {
    return false;
  }
};

const PublicRoute = () => {
  return isLoggedIn() ? <Navigate to="/" replace /> : <Outlet />;
};

export default PublicRoute;
