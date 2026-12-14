const express = require("express");
const router = express.Router();
const taskController = require("./../controllers/taskController");
const { protect, admin } = require("./../middlewares/authMiddleware");

// Assignee-level routes (controller enforces that the user is the assignee).
router.get("/my-tasks", protect, taskController.getMyTasks);
router.patch("/:taskId/status", protect, taskController.updateTaskStatus);
router.post("/:taskId/add-comment", protect, taskController.addComment);
router.delete(
  "/:taskId/comment/:commentId",
  protect,
  taskController.deleteComment,
);
router.put(
  "/:taskId/comments/:commentId",
  protect,
  taskController.updateComment,
);

// Admin-only routes.
router.use(protect, admin);
router.get("/recent-tasks", taskController.recentTasks);
router.post("/:taskId/assign", taskController.assignTask);
router.patch("/:taskId/due-date", taskController.updateDueDate);
router.patch("/:taskId/priority", taskController.updateTasksPriority);
router
  .route("/")
  .post(taskController.addTasks)
  .get(taskController.fetchAllTasks);
router
  .route("/:taskId")
  .delete(taskController.deleteTask)
  .put(taskController.updateTasks);

module.exports = router;
