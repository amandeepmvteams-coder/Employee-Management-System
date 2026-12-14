const mongoose = require("mongoose");
const Task = require("./../model/taskModel");
const User = require("./../model/userModel");

const TASK_STATUSES = Task.schema.path("status").enumValues;
const TASK_PRIORITIES = Task.schema.path("priority").enumValues;
const UPDATE_OPTIONS = { returnDocument: "after", runValidators: true };
const POPULATE_FIELDS = "name role email profilePhoto";

const invalidId = (res, label = "id") =>
  res.status(400).json({ success: false, message: `Invalid ${label}` });

const parseDate = (value) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

// Returns an error message, or null when assignTo is a non-empty array of
// ObjectIds that all belong to existing employees.
const validateAssignees = async (assignTo) => {
  if (!Array.isArray(assignTo) || assignTo.length === 0) {
    return "assignTo must be a non-empty array of employee ids";
  }
  if (!assignTo.every((id) => mongoose.isValidObjectId(id))) {
    return "assignTo contains an invalid employee id";
  }
  const uniqueIds = [...new Set(assignTo.map(String))];
  const found = await User.countDocuments({
    _id: { $in: uniqueIds },
    role: "employee",
  });
  if (found !== uniqueIds.length) {
    return "assignTo contains an unknown employee";
  }
  return null;
};

const isAdmin = (user) => user?.role === "admin";

const isAssignee = (task, userId) =>
  (task.assignTo || []).some(
    (id) => id && (id._id || id).toString() === userId.toString(),
  );

exports.addTasks = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Unauthorized",
      });
    }

    const createdBy = req.user._id;

    const {
      title,
      description,
      assignTo,
      startDate,
      dueDate,
      priority,
      remarks,
      status,
    } = req.body;
    if (!title || !description || !assignTo || !startDate || !dueDate) {
      return res.status(400).json({
        message: "Please fill all required fields",
      });
    }

    const parsedStart = parseDate(startDate);
    const parsedDue = parseDate(dueDate);
    if (!parsedStart || !parsedDue) {
      return res.status(400).json({ message: "Invalid start or due date" });
    }

    if (parsedDue < parsedStart) {
      return res.status(400).json({
        message: "Due date must be after start date",
      });
    }

    if (priority !== undefined && !TASK_PRIORITIES.includes(priority)) {
      return res.status(400).json({ message: "Invalid priority" });
    }
    if (status !== undefined && !TASK_STATUSES.includes(status)) {
      return res.status(400).json({ message: "Invalid status" });
    }

    const assigneeError = await validateAssignees(assignTo);
    if (assigneeError) {
      return res.status(400).json({ message: assigneeError });
    }

    const task = await Task.create({
      title,
      description,
      assignTo,
      startDate: parsedStart,
      dueDate: parsedDue,
      priority,
      remarks,
      createdBy,
      status,
    });

    res.status(201).json({
      message: "Task added successfully",
      task,
    });
  } catch (error) {
    res.status(500).json({
      message: "Server Error",
      error: error.message,
    });
  }
};

exports.fetchAllTasks = async (req, res) => {
  try {
    const tasks = await Task.find({})
      .sort({ createdAt: -1 })
      .populate("assignTo createdBy comments.user", POPULATE_FIELDS);
    res.status(200).json(tasks);
  } catch (error) {
    res.status(500).json({
      message: "Server Error",
      error: error.message,
    });
  }
};

exports.deleteTask = async (req, res) => {
  try {
    const { taskId } = req.params;
    if (!mongoose.isValidObjectId(taskId)) return invalidId(res, "task id");

    const deletedTask = await Task.findByIdAndDelete(taskId);

    if (!deletedTask) {
      return res.status(404).json({
        success: false,
        message: "Task not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Task deleted successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.updateTasks = async (req, res) => {
  try {
    const { taskId } = req.params;
    if (!mongoose.isValidObjectId(taskId)) return invalidId(res, "task id");

    const {
      title,
      status,
      description,
      priority,
      startDate,
      dueDate,
      assignTo,
      remarks,
    } = req.body;
    const task = await Task.findById(taskId);
    if (!task) {
      return res.status(404).json({
        message: "Task not found",
      });
    }

    let parsedStart = null;
    let parsedDue = null;
    if (startDate) {
      parsedStart = parseDate(startDate);
      if (!parsedStart) {
        return res.status(400).json({ message: "Invalid start date" });
      }
    }
    if (dueDate) {
      parsedDue = parseDate(dueDate);
      if (!parsedDue) {
        return res.status(400).json({ message: "Invalid due date" });
      }
    }

    const effectiveStart = parsedStart ?? task.startDate;
    const effectiveDue = parsedDue ?? task.dueDate;
    if (effectiveStart && effectiveDue && effectiveDue < effectiveStart) {
      return res.status(400).json({
        message: "Due date must be after start date",
      });
    }

    if (status && !TASK_STATUSES.includes(status)) {
      return res.status(400).json({ message: "Invalid status" });
    }
    if (priority && !TASK_PRIORITIES.includes(priority)) {
      return res.status(400).json({ message: "Invalid priority" });
    }

    if (assignTo !== undefined) {
      const assigneeError = await validateAssignees(assignTo);
      if (assigneeError) {
        return res.status(400).json({ message: assigneeError });
      }
      task.assignTo = assignTo;
    }

    if (title) task.title = title;
    if (status) task.status = status;
    if (description) task.description = description;
    if (priority) task.priority = priority;
    if (parsedDue) task.dueDate = parsedDue;
    if (parsedStart) task.startDate = parsedStart;
    if (remarks !== undefined) task.remarks = remarks ?? "";

    await task.save();
    res.status(200).json({
      message: "Task updated successfully",
      task,
    });
  } catch (error) {
    res.status(500).json({
      message: "Server Error",
      error: error.message,
    });
  }
};

exports.assignTask = async (req, res) => {
  try {
    const { taskId } = req.params;
    if (!mongoose.isValidObjectId(taskId)) return invalidId(res, "task id");

    const { assignTo } = req.body;

    const assigneeError = await validateAssignees(assignTo);
    if (assigneeError) {
      return res.status(400).json({ success: false, message: assigneeError });
    }

    const task = await Task.findByIdAndUpdate(
      taskId,
      { assignTo },
      UPDATE_OPTIONS,
    ).populate("assignTo", "name email");

    if (!task) {
      return res
        .status(404)
        .json({ success: false, message: "Task not found" });
    }

    res.status(200).json({
      success: true,
      data: task,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.updateTaskStatus = async (req, res) => {
  try {
    const { taskId } = req.params;
    if (!mongoose.isValidObjectId(taskId)) return invalidId(res, "task id");

    const { status } = req.body;

    if (!TASK_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `status must be one of: ${TASK_STATUSES.join(", ")}`,
      });
    }

    const task = await Task.findById(taskId).select("assignTo");
    if (!task) {
      return res
        .status(404)
        .json({ success: false, message: "Task not found" });
    }

    if (!isAdmin(req.user) && !isAssignee(task, req.user._id)) {
      return res.status(403).json({
        success: false,
        message: "You are not allowed to update this task.",
      });
    }

    const updatedTask = await Task.findByIdAndUpdate(
      taskId,
      { status },
      UPDATE_OPTIONS,
    ).populate("assignTo", "name email");

    if (!updatedTask) {
      return res
        .status(404)
        .json({ success: false, message: "Task not found" });
    }

    res.status(200).json({
      success: true,
      task: updatedTask,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.updateDueDate = async (req, res) => {
  try {
    const { taskId } = req.params;
    if (!mongoose.isValidObjectId(taskId)) return invalidId(res, "task id");

    const { dueDate } = req.body;

    if (!dueDate) {
      return res.status(400).json({
        message: "dueDate is required",
      });
    }

    const parsedDueDate = parseDate(dueDate);

    if (!parsedDueDate) {
      return res.status(400).json({
        message: "Invalid due date",
      });
    }

    const task = await Task.findById(taskId);

    if (!task) {
      return res.status(404).json({
        message: "Task not found",
      });
    }

    if (task.startDate && parsedDueDate < task.startDate) {
      return res.status(400).json({
        message: "Due date must be after start date",
      });
    }

    const updatedTask = await Task.findByIdAndUpdate(
      taskId,
      { dueDate: parsedDueDate },
      UPDATE_OPTIONS,
    ).populate("assignTo", "name email");

    if (!updatedTask) {
      return res.status(404).json({ message: "Task not found" });
    }

    return res.status(200).json({
      message: "Due date updated successfully",
      data: updatedTask,
    });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to update due date",
      error: error.message,
    });
  }
};

exports.updateTasksPriority = async (req, res) => {
  try {
    const { taskId } = req.params;
    if (!mongoose.isValidObjectId(taskId)) return invalidId(res, "task id");

    const { priority } = req.body;

    if (!priority) {
      return res.status(400).json({
        message: "priority is required",
      });
    }
    if (!TASK_PRIORITIES.includes(priority)) {
      return res.status(400).json({
        success: false,
        message: `priority must be one of: ${TASK_PRIORITIES.join(", ")}`,
      });
    }

    const updatedTask = await Task.findByIdAndUpdate(
      taskId,
      { priority },
      UPDATE_OPTIONS,
    ).populate("assignTo", "name email");

    if (!updatedTask) {
      return res
        .status(404)
        .json({ success: false, message: "Task not found" });
    }

    res.status(200).json({
      success: true,
      task: updatedTask,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getMyTasks = async (req, res) => {
  try {
    const userId = req.user._id;
    const [totalTasks, tasks] = await Promise.all([
      Task.countDocuments({ assignTo: userId }),
      Task.find({ assignTo: userId })
        .sort({ createdAt: -1 })
        .populate(
          "assignTo createdBy comments.user",
          "_id name role email profilePhoto",
        ),
    ]);
    res.status(200).json({
      totalTasks,
      tasks,
    });
  } catch (error) {
    res.status(500).json({
      message: "Server Error",
      error: error.message,
    });
  }
};

exports.recentTasks = async (req, res) => {
  try {
    const tasks = await Task.find({})
      .sort({ createdAt: -1 })
      .limit(5)
      .populate("assignTo createdBy comments.user", POPULATE_FIELDS);
    res.status(200).json(tasks);
  } catch (error) {
    res.status(500).json({
      message: "Server Error",
      error: error.message,
    });
  }
};

exports.addComment = async (req, res) => {
  try {
    const { taskId } = req.params;
    if (!mongoose.isValidObjectId(taskId)) return invalidId(res, "task id");

    const message = req.body.comment;
    const userId = req.user._id;

    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({
        success: false,
        message: "Comment is required.",
      });
    }

    const task = await Task.findById(taskId);

    if (!task) {
      return res.status(404).json({
        success: false,
        message: "Task not found.",
      });
    }

    const isCreator =
      !!task.createdBy && task.createdBy.toString() === userId.toString();

    if (!isAdmin(req.user) && !isAssignee(task, userId) && !isCreator) {
      return res.status(403).json({
        success: false,
        message: "You are not allowed to comment on this task.",
      });
    }

    task.comments.push({
      user: userId,
      message: message.trim(),
    });

    await task.save();

    await task.populate("comments.user", "name role profilePhoto");

    return res.status(201).json({
      success: true,
      message: "Comment added successfully.",
      comments: task.comments,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.deleteComment = async (req, res) => {
  try {
    const { taskId, commentId } = req.params;
    if (!mongoose.isValidObjectId(taskId)) return invalidId(res, "task id");
    if (!mongoose.isValidObjectId(commentId)) {
      return invalidId(res, "comment id");
    }

    const task = await Task.findById(taskId);

    if (!task) {
      return res.status(404).json({
        success: false,
        message: "Task not found.",
      });
    }

    const comment = task.comments.id(commentId);

    if (!comment) {
      return res.status(404).json({
        success: false,
        message: "Comment not found.",
      });
    }

    const isOwner =
      !!comment.user && comment.user.toString() === req.user._id.toString();

    if (!isAdmin(req.user) && !isOwner) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to delete this comment.",
      });
    }

    comment.deleteOne();
    await task.save();

    await task.populate({
      path: "comments.user",
      select: "name email profilePhoto role",
    });

    return res.status(200).json({
      success: true,
      message: "Comment deleted successfully.",
      comments: task.comments,
    });
  } catch (error) {
    console.error("Delete Comment Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal Server Error.",
    });
  }
};

exports.updateComment = async (req, res) => {
  try {
    const { taskId, commentId } = req.params;
    if (!mongoose.isValidObjectId(taskId)) return invalidId(res, "task id");
    if (!mongoose.isValidObjectId(commentId)) {
      return invalidId(res, "comment id");
    }

    const { message } = req.body;

    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({
        success: false,
        message: "Comment message is required.",
      });
    }

    // Not populated: comment.user stays a raw ObjectId, so the ownership
    // check works even if the author's account was deleted.
    const task = await Task.findById(taskId);

    if (!task) {
      return res.status(404).json({
        success: false,
        message: "Task not found.",
      });
    }

    const comment = task.comments.id(commentId);

    if (!comment) {
      return res.status(404).json({
        success: false,
        message: "Comment not found.",
      });
    }

    // Only comment owner can edit
    if (!comment.user || comment.user.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to update this comment.",
      });
    }

    comment.message = message.trim();
    comment.isEdited = true;
    comment.editedAt = new Date();

    await task.save();

    await task.populate("comments.user", "name email profilePhoto role");

    return res.status(200).json({
      success: true,
      message: "Comment updated successfully.",
      comments: task.comments,
    });
  } catch (error) {
    console.error("Update Comment Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal Server Error.",
    });
  }
};
