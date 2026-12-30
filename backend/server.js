const dotEnv = require("dotenv");
dotEnv.config();

const REQUIRED_ENV = ["JWT_SECURE", "DATABASE_URL"];
const missingEnv = REQUIRED_ENV.filter((key) => !process.env[key]);
if (missingEnv.length) {
  console.error(`Missing required env vars: ${missingEnv.join(", ")}`);
  process.exit(1);
}

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const compression = require("compression");
const { rateLimit } = require("express-rate-limit");
const multer = require("multer");
const DB = require("./config/db");
const userRoutes = require("./routes/userRoutes");
const employeeRoutes = require("./routes/employeeRoutes");
const uploadRoutes = require("./routes/uploadRoutes");
const taskRoutes = require("./routes/taskRoutes");
const attendanceRoutes = require("./routes/attendanceRoute");
const leaveRoutes = require("./routes/leaveRoutes");

const app = express();
const isProduction = process.env.NODE_ENV === "production";

// Number of reverse-proxy hops in front of the app (needed for correct client IPs in rate limiting).
const trustProxy = Number.parseInt(process.env.TRUST_PROXY ?? "1", 10);
app.set("trust proxy", Number.isNaN(trustProxy) ? 0 : trustProxy);

const DEFAULT_CORS_ORIGINS = [
  "http://localhost:5173",
  "https://employee-hub-frontend-lime.vercel.app",
  "http://employee-hub.duckdns.org",
];
const corsOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean)
  : DEFAULT_CORS_ORIGINS;

const corsOptions = {
  origin: corsOrigins,
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
};

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 500,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many requests, please try again later" },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many attempts, please try again later" },
});

app.use(helmet());
app.use(cors(corsOptions));
app.use(compression());
app.use(express.json({ limit: "1mb" }));

app.get("/", (req, res) => {
  res.end("Welcome to Employee Managment System");
});

app.use("/api", apiLimiter);
app.use(["/api/v1/users/login", "/api/v1/users/register"], authLimiter);

app.use("/api/v1/users", userRoutes);
app.use("/api/v1/employee", employeeRoutes);
app.use("/api/v1/tasks", taskRoutes);
app.use("/api/v1/upload", uploadRoutes);
app.use("/api/v1/attendance", attendanceRoutes);
app.use("/api/v1/leave", leaveRoutes);

app.use((req, res) => {
  res.status(404).json({ message: "Route not found" });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ message: err.message });
  }
  if (err.name === "CastError") {
    return res.status(400).json({ message: "Invalid id or value" });
  }
  const status = err.status || err.statusCode;
  if (status >= 400 && status < 500) {
    return res.status(status).json({ message: err.expose === false ? "Bad Request" : err.message });
  }

  console.error(err);
  res.status(500).json({
    message: "Server Error",
    ...(isProduction ? {} : { error: err.message }),
  });
});

const Port = process.env.PORT || 8000;
DB().then(() => {
  app.listen(Port, () => {
    console.log(`Server is listening on port ${Port}`);
  });
});
