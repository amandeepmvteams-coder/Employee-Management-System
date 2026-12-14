const express = require("express");
const router = express.Router();
const leaveController = require("../controllers/leaveConroller");
const { protect, admin } = require("../middlewares/authMiddleware");

// Employees may act only on their own leaves; admins on anyone (enforced in controller).
router.post("/add-leave", protect, leaveController.addLeave);
router.get(
  "/:employeeId/leaves",
  protect,
  leaveController.fetchLeavesByEmployeeId,
);

router.get("/stats", protect, admin, leaveController.getLeaveDashboardStats);
router.put(
  "/:leaveId/status",
  protect,
  admin,
  leaveController.updateLeaveStatus,
);
router.route("/").get(protect, admin, leaveController.fetchLeaves);
router
  .route("/:leaveId")
  .put(protect, admin, leaveController.updateLeave)
  .delete(protect, admin, leaveController.deleteLeave);

module.exports = router;
