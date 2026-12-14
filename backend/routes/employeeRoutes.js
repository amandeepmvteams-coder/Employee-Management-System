const express = require("express");
const router = express.Router();
const employeeController = require("./../controllers/employeeController");
const { protect, admin } = require("./../middlewares/authMiddleware");

router.post("/add-employee", protect, admin, employeeController.addEmployee);
router.get("/dashboard", protect, admin, employeeController.fetchDashboard);
router.get(
  "/employee-count",
  protect,
  admin,
  employeeController.employeeCount,
);
router.get(
  "/department-stats",
  protect,
  admin,
  employeeController.fetchEmpoyeeCountByDepartment,
);

// GET /:id and GET / are open to employees; the controller restricts what they can see.
router
  .route("/:id")
  .delete(protect, admin, employeeController.deleteEmployee)
  .put(protect, admin, employeeController.updateEmployee)
  .get(protect, employeeController.employeeDetails);
router.route("/").get(protect, employeeController.fetchEmployeeOnly);

module.exports = router;
