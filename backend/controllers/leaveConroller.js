const mongoose = require("mongoose");
const User = require("../model/userModel");
const Attendance = require("../model/attendanceModel");
const Leave = require("../model/leaveModel");
const { getISTDayRange } = require("../utils/date");

const TIME_ZONE = "Asia/Kolkata";
const DAY_MS = 24 * 60 * 60 * 1000; // IST has no DST, so a day is always 24h
const LEAVE_TYPES = ["Sick", "Casual", "Paid", "Unpaid", "HalfDay", "Other"];
const LEAVE_STATUSES = ["Pending", "Approved", "Rejected"];
const EMPLOYEE_FIELDS = "name profilePhoto department designation weeklyOffs";

const weekdayFormatter = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  timeZone: TIME_ZONE,
});

// ---------- helpers ----------

const istDayName = (date) => weekdayFormatter.format(date);

const parseDate = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

const isAdmin = (req) => req.user && req.user.role === "admin";

const sendError = (res, error, label) => {
  if (label) console.error(`${label}:`, error);
  if (error && (error.name === "ValidationError" || error.name === "CastError")) {
    return res.status(400).json({ success: false, message: error.message });
  }
  return res.status(500).json({
    success: false,
    message: "Server Error",
    error: error && error.message,
  });
};

/**
 * Returns IST day-start instants for every day of the leave range that is not
 * a weekly off. HalfDay -> only its start day.
 */
const getLeaveWorkingDays = (startDate, endDate, leaveType, weeklyOffs = []) => {
  const { start } = getISTDayRange(new Date(startDate));
  if (leaveType === "HalfDay" || !endDate) {
    return weeklyOffs.includes(istDayName(start)) ? [] : [start];
  }
  const { end } = getISTDayRange(new Date(endDate));
  const days = [];
  for (let t = start.getTime(); t <= end.getTime(); t += DAY_MS) {
    const day = new Date(t);
    if (!weeklyOffs.includes(istDayName(day))) days.push(day);
  }
  return days;
};

/** Real instant range [start, end] covered by a leave (IST whole days). */
const getLeaveRange = (startDate, endDate, leaveType) => {
  const { start } = getISTDayRange(new Date(startDate));
  const { end } = getISTDayRange(
    new Date(leaveType === "HalfDay" || !endDate ? startDate : endDate),
  );
  return { start, end };
};

const computeTotalDays = (startDate, endDate, leaveType, weeklyOffs) => {
  const days = getLeaveWorkingDays(startDate, endDate, leaveType, weeklyOffs);
  if (leaveType === "HalfDay") return days.length ? 0.5 : 0;
  return days.length;
};

const getLeaveDays = (leave, weeklyOffs) => {
  if (typeof leave.totalDays === "number") return leave.totalDays;
  if (!leave.startDate) return 0;
  return computeTotalDays(
    leave.startDate,
    leave.endDate,
    leave.leaveType,
    weeklyOffs || [],
  );
};

const formatLeave = (leave) => {
  const obj = leave.toObject();
  const weeklyOffs = (obj.employee && obj.employee.weeklyOffs) || [];
  return { ...obj, leaveDays: getLeaveDays(obj, weeklyOffs) };
};

/**
 * Finds a non-rejected leave of `employee` overlapping [start, end].
 * Handles full-day (endDate set) and HalfDay (endDate null) in both directions.
 */
const findOverlappingLeave = (employee, start, end, excludeId) => {
  const filter = {
    employee,
    status: { $ne: "Rejected" },
    $or: [
      { endDate: { $ne: null }, startDate: { $lte: end }, endDate: { $gte: start } },
      { endDate: null, startDate: { $gte: start, $lte: end } },
    ],
  };
  if (excludeId) filter._id = { $ne: excludeId };
  return Leave.findOne(filter);
};

/** CONTRACT decision 6: create/convert Attendance "Leave" docs for an approved leave. */
const applyLeaveAttendance = async (leave, weeklyOffs) => {
  const employee = leave.employee && leave.employee._id ? leave.employee._id : leave.employee;
  const days = getLeaveWorkingDays(
    leave.startDate,
    leave.endDate,
    leave.leaveType,
    weeklyOffs,
  );
  for (const dayStart of days) {
    const { start, end } = getISTDayRange(dayStart);
    const existing = await Attendance.findOne({
      employee,
      date: { $gte: start, $lte: end },
    });
    if (existing) {
      if (existing.status === "Present") continue; // never overwrite Present
      await Attendance.updateOne(
        { _id: existing._id },
        { $set: { status: "Leave", leaveType: leave.leaveType } },
        { runValidators: true },
      );
    } else {
      await Attendance.updateOne(
        { employee, date: start },
        {
          $setOnInsert: {
            employee,
            date: start,
            status: "Leave",
            leaveType: leave.leaveType,
          },
        },
        { upsert: true, runValidators: true },
      );
    }
  }
};

/** CONTRACT decision 6: remove Attendance "Leave" docs for the leave's range. */
const removeLeaveAttendance = async (leave) => {
  if (!leave.startDate) return;
  const employee = leave.employee && leave.employee._id ? leave.employee._id : leave.employee;
  const { start, end } = getLeaveRange(leave.startDate, leave.endDate, leave.leaveType);
  await Attendance.deleteMany({
    employee,
    status: "Leave",
    date: { $gte: start, $lte: end },
  });
};

// ---------- controllers ----------

exports.addLeave = async (req, res) => {
  try {
    const { startDate, endDate, startTime, endTime, leaveType, reason } = req.body;

    // CONTRACT decision 2: non-admins can only apply for themselves
    const employee = isAdmin(req) ? req.body.employee : req.user && req.user._id;

    if (!employee || !leaveType || !startDate) {
      return res.status(400).json({
        success: false,
        message: "Required fields missing",
      });
    }
    if (!mongoose.isValidObjectId(employee)) {
      return res.status(400).json({ success: false, message: "Invalid employee id" });
    }
    if (!LEAVE_TYPES.includes(leaveType)) {
      return res.status(400).json({ success: false, message: "Invalid leave type" });
    }

    const isHalfDay = leaveType === "HalfDay";
    const parsedStart = parseDate(startDate);
    const parsedEnd = isHalfDay ? null : parseDate(endDate);

    if (!parsedStart) {
      return res.status(400).json({ success: false, message: "Invalid start date" });
    }
    if (isHalfDay) {
      if (!startTime || !endTime) {
        return res.status(400).json({
          success: false,
          message: "Start time and End time are required",
        });
      }
    } else if (!endDate) {
      return res.status(400).json({ success: false, message: "End date is required" });
    } else if (!parsedEnd) {
      return res.status(400).json({ success: false, message: "Invalid end date" });
    }

    const employeeExists = await User.findById(employee);
    if (!employeeExists) {
      return res.status(404).json({ success: false, message: "Employee not found" });
    }
    const weeklyOffs = employeeExists.weeklyOffs || [];

    const { start, end } = getLeaveRange(parsedStart, parsedEnd, leaveType);

    if (end < start) {
      return res.status(400).json({
        success: false,
        message: "End date cannot be before start date",
      });
    }

    const totalDays = computeTotalDays(start, end, leaveType, weeklyOffs);
    if (totalDays === 0) {
      return res.status(400).json({
        success: false,
        message: isHalfDay
          ? `Half Day leave cannot be applied on ${istDayName(start)} because it is a weekly off`
          : "Selected dates contain only weekly offs",
      });
    }

    const existingLeave = await findOverlappingLeave(employee, start, end);
    if (existingLeave) {
      return res.status(400).json({
        success: false,
        message: isHalfDay
          ? "Leave already exists for this date"
          : "Leave already exists for the selected dates",
      });
    }

    const leave = await Leave.create({
      employee,
      leaveType,
      startDate: start,
      endDate: isHalfDay ? null : end,
      startTime: isHalfDay ? startTime : null,
      endTime: isHalfDay ? endTime : null,
      reason: reason || "",
      totalDays,
      status: "Pending",
      approvedBy: null,
      approvedAt: null,
    });

    return res.status(201).json({
      success: true,
      message: "Leave added successfully",
      leave,
    });
  } catch (error) {
    return sendError(res, error, "Add Leave Error");
  }
};

exports.fetchLeaves = async (req, res) => {
  try {
    const page = req.query.page ? Number(req.query.page) : null;
    const limit = req.query.limit ? Number(req.query.limit) : null;

    const totalLeaves = await Leave.countDocuments();

    let query = Leave.find({})
      .populate("employee", EMPLOYEE_FIELDS)
      .sort({ createdAt: -1 });
    if (page > 0 && limit > 0) {
      query = query.skip((page - 1) * limit).limit(limit);
    }
    const leaves = await query;
    const formattedLeaves = leaves.map(formatLeave);

    return res.status(200).json({
      success: true,
      message: "Successfully fetched leaves",
      totalLeaves,
      leaves: formattedLeaves,
      pagination:
        page > 0 && limit > 0
          ? {
              totalLeaves,
              currentPage: page,
              totalPages: Math.ceil(totalLeaves / limit),
              limit,
              hasNextPage: page < Math.ceil(totalLeaves / limit),
              hasPrevPage: page > 1,
            }
          : null,
    });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.updateLeave = async (req, res) => {
  try {
    const { leaveId } = req.params;
    if (!mongoose.isValidObjectId(leaveId)) {
      return res.status(400).json({ success: false, message: "Invalid leave id" });
    }
    const { status, startDate, endDate, leaveType, reason, startTime, endTime } = req.body;

    const leave = await Leave.findById(leaveId).populate("employee");
    if (!leave) {
      return res.status(404).json({ success: false, message: "Leave not found" });
    }
    if (!leave.employee) {
      return res.status(404).json({
        success: false,
        message: "Employee for this leave no longer exists",
      });
    }

    if (status !== undefined && !LEAVE_STATUSES.includes(status)) {
      return res.status(400).json({ success: false, message: "Invalid status" });
    }
    if (leaveType !== undefined && !LEAVE_TYPES.includes(leaveType)) {
      return res.status(400).json({ success: false, message: "Invalid leave type" });
    }

    const newLeaveType = leaveType || leave.leaveType;
    const isHalfDay = newLeaveType === "HalfDay";
    const newStatus = status || leave.status;

    const newStart = startDate ? parseDate(startDate) : leave.startDate;
    if (!newStart) {
      return res.status(400).json({ success: false, message: "Invalid start date" });
    }
    let newEnd = null;
    if (!isHalfDay) {
      newEnd = endDate ? parseDate(endDate) : leave.endDate;
      if (!newEnd) {
        return res.status(400).json({
          success: false,
          message: endDate ? "Invalid end date" : "End date is required",
        });
      }
    }

    const newStartTime = isHalfDay ? startTime || leave.startTime : null;
    const newEndTime = isHalfDay ? endTime || leave.endTime : null;
    if (isHalfDay && (!newStartTime || !newEndTime)) {
      return res.status(400).json({
        success: false,
        message: "Start time and End time are required",
      });
    }

    const { start, end } = getLeaveRange(newStart, newEnd, newLeaveType);
    if (end < start) {
      return res.status(400).json({
        success: false,
        message: "End date must be after start date",
      });
    }

    const weeklyOffs = leave.employee.weeklyOffs || [];
    const totalDays = computeTotalDays(start, end, newLeaveType, weeklyOffs);
    if (totalDays === 0) {
      return res.status(400).json({
        success: false,
        message: isHalfDay
          ? `Half Day leave cannot be applied on ${istDayName(start)} (Weekly Off)`
          : "Selected dates contain only weekly offs",
      });
    }

    if (newStatus !== "Rejected") {
      const overlap = await findOverlappingLeave(leave.employee._id, start, end, leave._id);
      if (overlap) {
        return res.status(400).json({
          success: false,
          message: "Leave already exists for the selected dates",
        });
      }
    }

    const wasApproved = leave.status === "Approved";
    const previous = {
      employee: leave.employee._id,
      startDate: leave.startDate,
      endDate: leave.endDate,
      leaveType: leave.leaveType,
    };

    leave.leaveType = newLeaveType;
    leave.startDate = start;
    leave.endDate = isHalfDay ? null : end;
    leave.startTime = newStartTime;
    leave.endTime = newEndTime;
    leave.totalDays = totalDays;
    if (reason !== undefined) leave.reason = reason;

    if (newStatus !== leave.status) {
      leave.status = newStatus;
      if (newStatus === "Approved") {
        leave.approvedBy = req.user ? req.user._id : null;
        leave.approvedAt = new Date();
      } else {
        leave.approvedBy = null;
        leave.approvedAt = null;
      }
    }

    await leave.save();

    // CONTRACT decision 6: keep attendance in sync
    if (wasApproved) await removeLeaveAttendance(previous);
    if (leave.status === "Approved") await applyLeaveAttendance(leave, weeklyOffs);

    return res.status(200).json({
      success: true,
      message: "Leave updated successfully",
      leave,
    });
  } catch (error) {
    return sendError(res, error, "Update Leave Error");
  }
};

exports.deleteLeave = async (req, res) => {
  try {
    const { leaveId } = req.params;
    if (!mongoose.isValidObjectId(leaveId)) {
      return res.status(400).json({ success: false, message: "Invalid leave id" });
    }
    const leave = await Leave.findByIdAndDelete(leaveId);
    if (!leave) {
      return res.status(404).json({ success: false, message: "Leave not found" });
    }
    if (leave.status === "Approved") {
      await removeLeaveAttendance(leave);
    }
    return res.status(200).json({
      success: true,
      message: "Leave deleted successfully",
    });
  } catch (error) {
    return sendError(res, error, "Delete Leave Error");
  }
};

exports.updateLeaveStatus = async (req, res) => {
  try {
    const { leaveId } = req.params;
    const { status } = req.body;

    if (!mongoose.isValidObjectId(leaveId)) {
      return res.status(400).json({ success: false, message: "Invalid leave id" });
    }
    if (!status) {
      return res.status(400).json({ success: false, message: "Status is required" });
    }
    if (!LEAVE_STATUSES.includes(status)) {
      return res.status(400).json({ success: false, message: "Invalid status" });
    }

    const existing = await Leave.findById(leaveId);
    if (!existing) {
      return res.status(404).json({ success: false, message: "Leave not found" });
    }
    const previousStatus = existing.status;

    const isApproved = status === "Approved";
    const update = {
      status,
      approvedBy: isApproved ? req.user._id : null,
      approvedAt: isApproved ? new Date() : null,
    };
    // Keep the original approver/time when re-approving an approved leave
    if (isApproved && previousStatus === "Approved") {
      update.approvedBy = existing.approvedBy || req.user._id;
      update.approvedAt = existing.approvedAt || new Date();
    }

    const leave = await Leave.findByIdAndUpdate(leaveId, update, {
      returnDocument: "after",
      runValidators: true,
    });
    if (!leave) {
      return res.status(404).json({ success: false, message: "Leave not found" });
    }

    // CONTRACT decision 6
    if (previousStatus === "Approved" && !isApproved) {
      await removeLeaveAttendance(leave);
    } else if (isApproved) {
      const employee = await User.findById(leave.employee).select("weeklyOffs");
      await applyLeaveAttendance(leave, (employee && employee.weeklyOffs) || []);
    }

    return res.status(200).json({
      success: true,
      message: "Status updated successfully",
      leave,
    });
  } catch (error) {
    return sendError(res, error, "Update Leave Status Error");
  }
};

exports.getLeaveDashboardStats = async (req, res) => {
  try {
    const { start: todayStart, end: todayEnd } = getISTDayRange();
    const today = { $gte: todayStart, $lte: todayEnd };

    const [
      totalRequests,
      approvedLeaves,
      pendingLeaves,
      rejectedLeaves,
      totalEmployees,
      approvedLeaveRecords,
      todayPresent,
      todayAbsent,
      todayLeave,
    ] = await Promise.all([
      Leave.countDocuments(),
      Leave.countDocuments({ status: "Approved" }),
      Leave.countDocuments({ status: "Pending" }),
      Leave.countDocuments({ status: "Rejected" }),
      User.countDocuments({ role: "employee", status: { $ne: "Inactive" } }),
      Leave.find({ status: "Approved" }).populate("employee", "weeklyOffs"),
      Attendance.countDocuments({ status: "Present", date: today }),
      Attendance.countDocuments({ status: "Absent", date: today }),
      Attendance.countDocuments({ status: "Leave", date: today }),
    ]);

    let plannedLeaves = 0;
    let unplannedLeaves = 0;
    let totalLeaveDays = 0;

    approvedLeaveRecords.forEach((leave) => {
      const diffDays =
        (new Date(leave.startDate) - new Date(leave.createdAt)) / DAY_MS;
      if (diffDays >= 1) plannedLeaves++;
      else unplannedLeaves++;

      const weeklyOffs = (leave.employee && leave.employee.weeklyOffs) || [];
      totalLeaveDays += getLeaveDays(leave, weeklyOffs);
    });

    return res.status(200).json({
      success: true,
      stats: {
        totalRequests,
        approvedLeaves,
        pendingLeaves,
        rejectedLeaves,
        plannedLeaves,
        unplannedLeaves,
        totalLeaveDays,
        todayPresent,
        todayAbsent,
        todayLeave,
        totalEmployees,
      },
    });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.fetchLeavesByEmployeeId = async (req, res) => {
  try {
    const { employeeId } = req.params;
    if (!mongoose.isValidObjectId(employeeId)) {
      return res.status(400).json({ success: false, message: "Invalid employee id" });
    }
    if (!isAdmin(req) && String(req.user && req.user._id) !== String(employeeId)) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to view these leaves",
      });
    }

    const page = req.query.page ? Number(req.query.page) : null;
    const limit = req.query.limit ? Number(req.query.limit) : null;

    const employee = await User.findById(employeeId).select("_id");
    if (!employee) {
      return res.status(404).json({ success: false, message: "Employee not Found" });
    }

    const totalLeaves = await Leave.countDocuments({ employee: employeeId });
    let query = Leave.find({ employee: employeeId })
      .populate("employee", EMPLOYEE_FIELDS)
      .sort({ createdAt: -1 });
    if (page > 0 && limit > 0) {
      query = query.skip((page - 1) * limit).limit(limit);
    }

    const leaves = await query;
    const formattedLeaves = leaves.map(formatLeave);

    return res.status(200).json({
      success: true,
      message: "Employee Leaves Found Successfully",
      totalLeaves,
      leave: formattedLeaves,
      pagination:
        page > 0 && limit > 0
          ? {
              totalLeaves,
              currentPage: page,
              totalPages: Math.ceil(totalLeaves / limit),
              limit,
              hasNextPage: page < Math.ceil(totalLeaves / limit),
              hasPrevPage: page > 1,
            }
          : null,
    });
  } catch (error) {
    return sendError(res, error);
  }
};
