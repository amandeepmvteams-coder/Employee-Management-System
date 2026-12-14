const jwt = require("jsonwebtoken");
const User = require("../model/userModel");

exports.protect = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const token =
      authHeader && authHeader.startsWith("Bearer ")
        ? authHeader.slice(7).trim()
        : null;

    if (!token) {
      return res.status(401).json({
        message: "No token provided",
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECURE);

    const currentUser = await User.findById(decoded.id).select("-password");

    if (!currentUser) {
      return res.status(401).json({
        message: "User not found",
      });
    }

    if (currentUser.status === "Inactive") {
      return res.status(403).json({
        message: "Account is inactive",
      });
    }

    req.user = currentUser;
  } catch {
    return res.status(401).json({
      message: "Token invalid or expired",
    });
  }

  next();
};

exports.admin = (req, res, next) => {
  if (req.user && req.user.role === "admin") {
    return next();
  }

  return res.status(403).json({
    message: "Not Authorized as Admin",
  });
};
