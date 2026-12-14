const User = require("../model/userModel");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");
const validator = require("validator");

const MIN_PASSWORD_LENGTH = 6;

const signToken = (id, rememberMe) => {
  const expiresIn = rememberMe
    ? process.env.JWT_EXPIRES_IN_REMEMBER || "7d"
    : process.env.JWT_EXPIRES_IN_NOT_REMEMBER || "1d";
  return jwt.sign({ id }, process.env.JWT_SECURE, { expiresIn });
};

const normalizeEmail = (email) =>
  typeof email === "string" ? email.trim().toLowerCase() : "";

const toPublicUser = (user) => ({
  _id: user._id,
  name: user.name,
  email: user.email,
  profilePhoto: user.profilePhoto,
  role: user.role,
  department: user.department,
  designation: user.designation,
});

exports.register = async (req, res) => {
  try {
    const { name, password, rememberMe } = req.body;
    const email = normalizeEmail(req.body.email);

    if (
      typeof name !== "string" ||
      !name.trim() ||
      !email ||
      typeof password !== "string" ||
      !password
    ) {
      return res.status(400).json({
        message: "All fields are required",
      });
    }

    if (!validator.isEmail(email)) {
      return res.status(400).json({
        message: "Invalid email address",
      });
    }

    if (password.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({
        message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters`,
      });
    }

    const existingUser = await User.findOne({ email });

    if (existingUser) {
      return res.status(409).json({
        message: "User already exists",
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    // role is never taken from the body; it defaults to "employee".
    const user = await User.create({
      name: name.trim(),
      email,
      password: hashedPassword,
      lastLogin: new Date(),
    });

    const token = signToken(user._id, rememberMe);

    res.status(201).json({
      message: "User registered successfully",
      user: toPublicUser(user),
      token,
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({
        message: "User already exists",
      });
    }
    console.error("Register error:", err);
    res.status(500).json({
      message: "Server Error",
    });
  }
};

exports.login = async (req, res) => {
  try {
    const { password, rememberMe } = req.body;
    const email = normalizeEmail(req.body.email);

    if (!email || typeof password !== "string" || !password) {
      return res.status(400).json({
        message: "All fields are required",
      });
    }

    const user = await User.findOne({ email }).select("+password");
    if (!user) {
      return res.status(401).json({
        message: "Invalid email or password",
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(401).json({
        message: "Invalid email or password",
      });
    }

    if (user.status === "Inactive") {
      return res.status(403).json({
        message: "Account is inactive. Please contact your administrator",
      });
    }

    await User.updateOne({ _id: user._id }, { lastLogin: new Date() });

    const token = signToken(user._id, rememberMe);

    res.status(200).json({
      message: "Successfully logged in",
      user: toPublicUser(user),
      token,
    });
  } catch (err) {
    console.error("Login error:", err);
    res.status(500).json({
      message: "Server Error",
    });
  }
};

exports.fetchAllUsers = async (req, res) => {
  try {
    const users = await User.find({});
    res.status(200).json({
      message: "Successfully fetched users",
      totalUsers: users.length,
      users,
    });
  } catch (error) {
    console.error("Fetch users error:", error);
    res.status(500).json({
      message: "Server Error",
    });
  }
};
