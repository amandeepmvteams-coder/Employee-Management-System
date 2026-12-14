const express = require("express");
const router = express.Router();
const attendanceController = require("./../controllers/attendanceController");
const { protect, admin } = require("./../middlewares/authMiddleware");

router.post("/check-in", protect, attendanceController.checkIn);
router.put("/check-out", protect, attendanceController.checkOut);
router.get("/today", protect, attendanceController.getTodayAttendance);

router.post(
  "/add-attendance",
  protect,
  admin,
  attendanceController.addAttendance,
);
router.patch(
  "/resume/:attendanceId",
  protect,
  attendanceController.resumeAttendance,
);
router.get(
  "/monthly/:year/:month",
  protect,
  admin,
  attendanceController.getMonthlyAttendance,
);
router.get(
  "/statistics",
  protect,
  attendanceController.getAttendanceStatistics,
);

router
  .route("/:id")
  .get(protect, admin, attendanceController.getAttendanceById)
  .put(protect, admin, attendanceController.updateAttendance)
  .delete(protect, admin, attendanceController.deleteAttendance);

router.route("/").get(protect, admin, attendanceController.getAllAttendance);

module.exports = router;
