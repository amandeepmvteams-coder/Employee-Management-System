const Attendance = require("../model/attendanceModel");
const Leave = require("../model/leaveModel");
const User = require("../model/userModel");
const mongoose = require("mongoose");
const {
  DAY_MS,
  DAY_NAMES,
  getISTParts,
  istStartOfDate,
  getISTDayRange,
  getISTDayName,
  getISTMonthRange,
  parseISTDate,
  parseISTTimeOnDate,
} = require("./../utils/date");

const EMPLOYEE_FIELDS = "name email designation department";
const NO_TIME_STATUSES = ["Absent", "Leave"];
// Most employees have the schema default weeklyOffs (["Sunday"]); the
// top-level `workingDays` of the monthly report is computed against it.
const DEFAULT_WEEKLY_OFFS = ["Sunday"];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const sendError = (res, error) => {
  let status = 500;
  if (error instanceof HttpError) status = error.status;
  else if (error?.code === 11000) status = 409;
  else if (
    error instanceof mongoose.Error.ValidationError ||
    error instanceof mongoose.Error.CastError
  )
    status = 400;

  const message =
    error?.code === 11000
      ? "Attendance record already exists for this employee on this date"
      : error.message;

  return res.status(status).json({ success: false, message });
};

const parseIntParam = (value) =>
  value === undefined || value === null || value === ""
    ? NaN
    : Number.isInteger(Number(value))
      ? Number(value)
      : NaN;

// Validates and returns { year, month } or throws HttpError(400).
const parseYearMonth = (year, month) => {
  const y = parseIntParam(year);
  const m = parseIntParam(month);
  if (!Number.isInteger(y) || y < 1970 || y > 9999) {
    throw new HttpError(400, "Invalid year");
  }
  if (!Number.isInteger(m) || m < 1 || m > 12) {
    throw new HttpError(400, "Invalid month (expected 1-12)");
  }
  return { year: y, month: m };
};

const parsePagination = (query, defaultLimit, { optional = false } = {}) => {
  if (optional && !query.page && !query.limit) return null;
  const page = Math.max(1, Math.floor(Number(query.page)) || 1);
  const limit = Math.min(
    100,
    Math.max(1, Math.floor(Number(query.limit)) || defaultLimit),
  );
  return { page, limit };
};

const timeOrThrow = (value, date, field) => {
  try {
    return parseISTTimeOnDate(value, date);
  } catch {
    throw new HttpError(400, `Invalid ${field} (expected HH:MM or ISO date)`);
  }
};

// Minutes between check-in and check-out; rejects negative durations.
const computeWorkDuration = (checkIn, checkOut) => {
  if (!checkIn || !checkOut) return 0;
  const diff = checkOut.getTime() - checkIn.getTime();
  if (diff < 0) {
    throw new HttpError(400, "Check-out time cannot be before check-in time");
  }
  return Math.floor(diff / 60000);
};

// Number of leave days of `leave` that fall within [rangeStart, rangeEnd],
// skipping the employee's weekly offs. HalfDay leaves count as 0.5 on their
// startDate only.
const countLeaveDaysInRange = (leave, rangeStart, rangeEnd, weeklyOffs) => {
  if (!leave.startDate) return 0;
  if (leave.leaveType === "HalfDay") {
    return leave.startDate >= rangeStart && leave.startDate <= rangeEnd
      ? 0.5
      : 0;
  }
  if (!leave.endDate) return 0;
  const from = new Date(
    Math.max(leave.startDate.getTime(), rangeStart.getTime()),
  );
  const to = new Date(Math.min(leave.endDate.getTime(), rangeEnd.getTime()));
  let days = 0;
  for (
    let day = getISTDayRange(from).start;
    day <= to;
    day = new Date(day.getTime() + DAY_MS)
  ) {
    if (!weeklyOffs?.includes(getISTDayName(day))) days++;
  }
  return days;
};

// Approved leaves overlapping an IST range. HalfDay leaves only match when
// their (single) startDate is inside the range.
const approvedLeavesInRangeFilter = (start, end) => ({
  status: "Approved",
  startDate: { $lte: end },
  $or: [
    { leaveType: { $ne: "HalfDay" }, endDate: { $gte: start } },
    { leaveType: "HalfDay", startDate: { $gte: start, $lte: end } },
  ],
});

exports.addAttendance = async (req, res) => {
  try {
    const { employee, date, status = "Present", leaveType } = req.body;

    if (!employee || !date) {
      throw new HttpError(400, "Employee and date are required");
    }
    if (!mongoose.isValidObjectId(employee)) {
      throw new HttpError(400, "Invalid employee id");
    }

    const attendanceDate = parseISTDate(date);
    if (!attendanceDate) throw new HttpError(400, "Invalid date");

    const employeeData = await User.findById(employee);
    if (!employeeData) {
      return res.status(404).json({ message: "Employee not found" });
    }

    const dayName = getISTDayName(attendanceDate);
    if (employeeData.weeklyOffs?.includes(dayName)) {
      throw new HttpError(
        400,
        `${dayName} is a weekly off for this employee`,
      );
    }

    const { start, end } = getISTDayRange(attendanceDate);

    const existingRecord = await Attendance.findOne({
      employee,
      date: { $gte: start, $lte: end },
    });
    if (existingRecord) {
      return res.status(409).json({
        message:
          "Attendance record already exists for this employee on this date",
      });
    }

    let checkIn = null;
    let checkOut = null;
    let workDuration = 0;

    if (!NO_TIME_STATUSES.includes(status)) {
      checkIn = timeOrThrow(req.body.checkIn, start, "checkIn") ?? null;
      checkOut = timeOrThrow(req.body.checkOut, start, "checkOut") ?? null;
      if (checkOut && !checkIn) {
        throw new HttpError(400, "Check-out requires a check-in time");
      }
      workDuration = computeWorkDuration(checkIn, checkOut);
    }

    const attendance = await Attendance.create({
      employee,
      date: start,
      checkIn,
      checkOut,
      status,
      leaveType: status === "Leave" && leaveType ? leaveType : undefined,
      workDuration,
    });
    const populatedAttendance = await attendance.populate(
      "employee",
      EMPLOYEE_FIELDS,
    );

    res.status(201).json({
      message: "Attendance record added successfully",
      attendance: populatedAttendance,
    });
  } catch (error) {
    sendError(res, error);
  }
};

exports.getAllAttendance = async (req, res) => {
  try {
    const pagination = parsePagination(req.query, 10, { optional: true });

    const filter = {};
    if (req.query.employee) {
      if (!mongoose.isValidObjectId(req.query.employee)) {
        throw new HttpError(400, "Invalid employee id");
      }
      filter.employee = req.query.employee;
    }
    if (req.query.month || req.query.year) {
      const { year, month } = parseYearMonth(req.query.year, req.query.month);
      const { start, end } = getISTMonthRange(year, month);
      filter.date = { $gte: start, $lte: end };
    }

    const totalRecords = await Attendance.countDocuments(filter);

    let query = Attendance.find(filter)
      .populate("employee", EMPLOYEE_FIELDS)
      .sort({ date: -1 });

    if (pagination) {
      query = query
        .skip((pagination.page - 1) * pagination.limit)
        .limit(pagination.limit);
    }

    const attendance = await query;

    let paginationInfo = null;
    if (pagination) {
      const { page, limit } = pagination;
      const totalPages = Math.ceil(totalRecords / limit);
      paginationInfo = {
        totalRecords,
        currentPage: page,
        totalPages,
        limit,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      };
    }

    res.status(200).json({
      totalRecords,
      attendance,
      pagination: paginationInfo,
    });
  } catch (error) {
    sendError(res, error);
  }
};

exports.getAttendanceById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      throw new HttpError(400, "Invalid attendance id");
    }
    const attendance = await Attendance.findById(id).populate(
      "employee",
      EMPLOYEE_FIELDS,
    );

    if (!attendance) {
      return res.status(404).json({ message: "Attendance record not found" });
    }

    res.status(200).json(attendance);
  } catch (error) {
    sendError(res, error);
  }
};

exports.updateAttendance = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      throw new HttpError(400, "Invalid attendance id");
    }
    const { status, leaveType, workDuration } = req.body;

    const attendance = await Attendance.findById(id);
    if (!attendance) {
      return res.status(404).json({ message: "Attendance record not found" });
    }

    // undefined = keep current value, null/"" = clear
    if (status !== undefined && status !== null && status !== "") {
      attendance.status = status;
    }

    if (attendance.status !== "Leave") {
      attendance.leaveType = undefined;
    } else if (leaveType !== undefined) {
      attendance.leaveType = leaveType || undefined;
    }

    if (NO_TIME_STATUSES.includes(attendance.status)) {
      attendance.checkIn = null;
      attendance.checkOut = null;
      attendance.workDuration = 0;
    } else {
      const newCheckIn = timeOrThrow(req.body.checkIn, attendance.date, "checkIn");
      const newCheckOut = timeOrThrow(
        req.body.checkOut,
        attendance.date,
        "checkOut",
      );
      if (newCheckIn !== undefined) attendance.checkIn = newCheckIn;
      if (newCheckOut !== undefined) attendance.checkOut = newCheckOut;

      if (attendance.checkOut && !attendance.checkIn) {
        throw new HttpError(400, "Check-out requires a check-in time");
      }

      if (attendance.checkIn || attendance.checkOut) {
        attendance.workDuration = computeWorkDuration(
          attendance.checkIn,
          attendance.checkOut,
        );
      } else if (workDuration !== undefined && workDuration !== null) {
        // No times recorded: accept a manual duration (minutes).
        const minutes = Number(workDuration);
        if (!Number.isFinite(minutes) || minutes < 0) {
          throw new HttpError(400, "workDuration must be a non-negative number");
        }
        attendance.workDuration = Math.floor(minutes);
      } else {
        attendance.workDuration = 0;
      }
    }

    await attendance.save();

    const populatedAttendance = await attendance.populate(
      "employee",
      EMPLOYEE_FIELDS,
    );

    res.status(200).json({
      message: "Attendance record updated successfully",
      attendance: populatedAttendance,
    });
  } catch (error) {
    sendError(res, error);
  }
};

exports.deleteAttendance = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      throw new HttpError(400, "Invalid attendance id");
    }
    const attendance = await Attendance.findByIdAndDelete(id);

    if (!attendance) {
      return res.status(404).json({ message: "Attendance record not found" });
    }

    res.status(200).json({ message: "Attendance record deleted successfully" });
  } catch (error) {
    sendError(res, error);
  }
};

exports.getAttendanceStatistics = async (req, res) => {
  try {
    const { month, year } = req.query;
    // Employees may only see their own statistics.
    const employeeId =
      req.user.role === "admin" ? req.query.employeeId : String(req.user._id);

    let range = null;
    if (month || year) {
      const ym = parseYearMonth(year, month);
      range = getISTMonthRange(ym.year, ym.month);
    }

    const matchStage = { role: "employee" };
    if (!employeeId) {
      // Match the other reports: list only active employees.
      matchStage.status = { $ne: "Inactive" };
    }
    if (employeeId) {
      if (!mongoose.isValidObjectId(employeeId)) {
        throw new HttpError(400, "Invalid employee id");
      }
      matchStage._id = new mongoose.Types.ObjectId(employeeId);
    }

    const attendanceMatch = range
      ? { date: { $gte: range.start, $lte: range.end } }
      : {};
    const leaveMatch = range
      ? approvedLeavesInRangeFilter(range.start, range.end)
      : { status: "Approved" };

    const statistics = await User.aggregate([
      { $match: matchStage },
      {
        $lookup: {
          from: "attendances",
          let: { employeeId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$employee", "$$employeeId"] },
                ...attendanceMatch,
              },
            },
          ],
          as: "attendanceRecords",
        },
      },
      {
        $lookup: {
          from: "leaves",
          let: { employeeId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$employee", "$$employeeId"] },
                ...leaveMatch,
              },
            },
            { $project: { leaveType: 1, startDate: 1, endDate: 1 } },
          ],
          as: "approvedLeaves",
        },
      },
      {
        $project: {
          _id: 1,
          employeeId: "$_id",
          employeeName: "$name",
          employeePhoto: "$profilePhoto",
          employeeEmail: "$email",
          weeklyOffs: 1,
          approvedLeaves: 1,

          totalPresent: {
            $size: {
              $filter: {
                input: "$attendanceRecords",
                as: "record",
                cond: { $eq: ["$$record.status", "Present"] },
              },
            },
          },

          totalAbsent: {
            $size: {
              $filter: {
                input: "$attendanceRecords",
                as: "record",
                cond: { $eq: ["$$record.status", "Absent"] },
              },
            },
          },

          totalRecords: { $size: "$attendanceRecords" },

          // Average over days actually worked (Present records).
          averageWorkDuration: {
            $ifNull: [
              {
                $avg: {
                  $map: {
                    input: {
                      $filter: {
                        input: "$attendanceRecords",
                        as: "record",
                        cond: { $eq: ["$$record.status", "Present"] },
                      },
                    },
                    as: "record",
                    in: "$$record.workDuration",
                  },
                },
              },
              0,
            ],
          },
        },
      },
      { $sort: { employeeName: 1 } },
    ]);

    // Leave days (within the month when filtered). Without a month filter
    // the whole leave span is counted.
    const rangeStart = range ? range.start : new Date(-8.64e15);
    const rangeEnd = range ? range.end : new Date(8.64e15);

    const result = statistics.map(({ approvedLeaves, weeklyOffs, ...stat }) => {
      let totalLeave = 0;
      let totalHalfDay = 0;
      for (const leave of approvedLeaves) {
        const days = countLeaveDaysInRange(
          leave,
          rangeStart,
          rangeEnd,
          weeklyOffs,
        );
        totalLeave += days;
        if (leave.leaveType === "HalfDay" && days > 0) totalHalfDay++;
      }
      return { ...stat, totalLeave, totalHalfDay };
    });

    res.status(200).json({
      success: true,
      count: result.length,
      statistics: result,
    });
  } catch (error) {
    sendError(res, error);
  }
};

exports.checkIn = async (req, res) => {
  try {
    const employeeId = req.user.id;

    const { start, end } = getISTDayRange();

    let attendance = await Attendance.findOne({
      employee: employeeId,
      date: { $gte: start, $lte: end },
    });

    if (attendance && attendance.checkIn) {
      return res.status(409).json({
        success: false,
        message: "You have already checked in today.",
      });
    }

    if (
      attendance &&
      attendance.status === "Leave" &&
      attendance.leaveType !== "HalfDay"
    ) {
      return res.status(409).json({
        success: false,
        message:
          "You are on approved leave today. Ask an admin to cancel the leave before checking in.",
      });
    }

    if (!attendance) {
      try {
        attendance = await Attendance.create({
          employee: employeeId,
          date: start,
          checkIn: new Date(),
          status: "Present",
        });
      } catch (error) {
        if (error?.code === 11000) {
          return res.status(409).json({
            success: false,
            message: "You have already checked in today.",
          });
        }
        throw error;
      }
    } else {
      // Half-day leave keeps its leaveType so the half day is still visible.
      attendance.checkIn = new Date();
      attendance.status = "Present";
      await attendance.save();
    }

    await attendance.populate("employee", EMPLOYEE_FIELDS);

    return res.status(200).json({
      success: true,
      message: "Checked in successfully.",
      attendance,
    });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.checkOut = async (req, res) => {
  try {
    const employeeId = req.user.id;

    const { start, end } = getISTDayRange();

    const attendance = await Attendance.findOne({
      employee: employeeId,
      date: { $gte: start, $lte: end },
    });

    if (!attendance) {
      return res.status(404).json({
        success: false,
        message: "You haven't checked in today.",
      });
    }

    if (!attendance.checkIn) {
      return res.status(400).json({
        success: false,
        message: "Please check in first.",
      });
    }

    if (attendance.checkOut) {
      return res.status(409).json({
        success: false,
        message: "You have already checked out today.",
      });
    }
    attendance.checkOut = new Date();
    attendance.workDuration = Math.max(
      0,
      Math.floor(
        (attendance.checkOut.getTime() - attendance.checkIn.getTime()) / 60000,
      ),
    );

    await attendance.save();

    await attendance.populate("employee", EMPLOYEE_FIELDS);

    res.status(200).json({
      success: true,
      message: "Checked out successfully.",
      attendance,
    });
  } catch (error) {
    sendError(res, error);
  }
};

exports.getTodayAttendance = async (req, res) => {
  try {
    const employeeId = req.user.id;

    const { start: startOfDay, end: endOfDay } = getISTDayRange();

    const attendance = await Attendance.findOne({
      employee: employeeId,
      date: { $gte: startOfDay, $lte: endOfDay },
    }).populate("employee", `${EMPLOYEE_FIELDS} profilePhoto`);

    res.status(200).json({
      success: true,
      attendance,
    });
  } catch (error) {
    sendError(res, error);
  }
};

exports.getMonthlyAttendance = async (req, res) => {
  try {
    const { year, month } = parseYearMonth(req.params.year, req.params.month);
    const { page, limit } = parsePagination(req.query, 7);

    const {
      start: startDate,
      end: endDate,
      daysInMonth,
    } = getISTMonthRange(year, month);

    // IST weekday name for every day of the month (1-based).
    const dayNames = [];
    for (let day = 1; day <= daysInMonth; day++) {
      dayNames[day] =
        DAY_NAMES[getISTParts(istStartOfDate(year, month, day)).weekday];
    }
    const countWorkingDays = (weeklyOffs) =>
      dayNames.filter((name) => name && !weeklyOffs?.includes(name)).length;

    // Top-level figure assumes the default weekly off (Sunday); each employee
    // row carries its own `workingDays` based on their weeklyOffs.
    const workingDays = countWorkingDays(DEFAULT_WEEKLY_OFFS);

    const employeeFilter = { role: "employee", status: { $ne: "Inactive" } };

    const totalEmployees = await User.countDocuments(employeeFilter);
    const totalPages = Math.ceil(totalEmployees / limit);

    const employees = await User.find(employeeFilter)
      .select("_id name profilePhoto weeklyOffs")
      .sort({ name: 1, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit);

    const employeeIds = employees.map((employee) => employee._id);

    const attendanceRecords = await Attendance.find({
      employee: { $in: employeeIds },
      date: { $gte: startDate, $lte: endDate },
    });

    const approvedLeaves = await Leave.find({
      employee: { $in: employeeIds },
      ...approvedLeavesInRangeFilter(startDate, endDate),
    });

    const inMonth = (date) => date >= startDate && date <= endDate;

    const result = employees.map((employee) => {
      const id = employee._id.toString();
      const weeklyOffs = employee.weeklyOffs;
      const isWeeklyOff = (date) => weeklyOffs?.includes(getISTDayName(date));

      const attendanceMap = {};
      for (let day = 1; day <= daysInMonth; day++) {
        attendanceMap[day] = weeklyOffs?.includes(dayNames[day])
          ? { status: "Weekend" }
          : null;
      }

      const employeeRecords = attendanceRecords.filter(
        (record) => record.employee?.toString() === id,
      );
      const employeeLeaves = approvedLeaves.filter(
        (leave) => leave.employee?.toString() === id,
      );

      // Mark approved leaves
      employeeLeaves.forEach((leave) => {
        if (leave.leaveType === "HalfDay") {
          if (!leave.startDate || !inMonth(leave.startDate)) return;
          attendanceMap[getISTParts(leave.startDate).day] = {
            status: "HalfDay",
            leaveType: leave.leaveType,
            leaveId: leave._id,
          };
          return;
        }
        if (!leave.startDate || !leave.endDate) return;

        const from = new Date(
          Math.max(leave.startDate.getTime(), startDate.getTime()),
        );
        const to = new Date(
          Math.min(leave.endDate.getTime(), endDate.getTime()),
        );
        for (
          let day = getISTDayRange(from).start;
          day <= to;
          day = new Date(day.getTime() + DAY_MS)
        ) {
          if (isWeeklyOff(day)) continue;
          attendanceMap[getISTParts(day).day] = {
            status: "Leave",
            leaveType: leave.leaveType,
            leaveId: leave._id,
          };
        }
      });

      // Override leave with actual attendance if exists
      employeeRecords.forEach((record) => {
        const isHalfDayLeave =
          record.status === "Leave" && record.leaveType === "HalfDay";
        attendanceMap[getISTParts(record.date).day] = {
          attendanceId: record._id,
          status: isHalfDayLeave ? "HalfDay" : record.status,
          checkIn: record.checkIn,
          checkOut: record.checkOut,
          workDuration: record.workDuration,
          leaveType: record.leaveType,
        };
      });

      const workedRecords = employeeRecords.filter(
        (record) => !isWeeklyOff(record.date),
      );
      const presentCount = workedRecords.filter(
        (record) => record.status === "Present",
      ).length;
      const absentCount = workedRecords.filter(
        (record) => record.status === "Absent",
      ).length;

      // Full leave day = 1, half-day leave = 0.5
      let leaveCount = 0;
      Object.values(attendanceMap).forEach((day) => {
        if (!day) return;
        if (day.status === "HalfDay" || day.leaveType === "HalfDay") {
          leaveCount += 0.5;
        } else if (day.status === "Leave") {
          leaveCount += 1;
        }
      });

      return {
        employeeId: employee._id,
        employeeCode: null,
        employeeName: employee.name,
        profilePhoto: employee.profilePhoto,
        attendance: attendanceMap,
        workingDays: countWorkingDays(weeklyOffs),
        presentCount,
        absentCount,
        leaveCount,
      };
    });

    res.status(200).json({
      success: true,
      daysInMonth,
      workingDays,
      totalEmployees,
      data: result,
      pagination: {
        currentPage: page,
        totalPages,
        totalEmployees,
        limit,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
    });
  } catch (error) {
    if (!(error instanceof HttpError)) {
      console.error("Monthly Attendance Error:", error);
    }
    sendError(res, error);
  }
};

exports.resumeAttendance = async (req, res) => {
  try {
    const { attendanceId } = req.params;
    if (!mongoose.isValidObjectId(attendanceId)) {
      throw new HttpError(400, "Invalid attendance id");
    }

    const attendance = await Attendance.findById(attendanceId);

    if (!attendance) {
      return res.status(404).json({
        success: false,
        message: "Attendance not found",
      });
    }

    if (req.user.role !== "admin") {
      if (!attendance.employee.equals(req.user._id)) {
        return res.status(403).json({
          success: false,
          message: "You can only resume your own attendance",
        });
      }
      const { start, end } = getISTDayRange();
      if (attendance.date < start || attendance.date > end) {
        return res.status(400).json({
          success: false,
          message: "Only today's attendance can be resumed",
        });
      }
    }

    if (!attendance.checkOut) {
      return res.status(400).json({
        success: false,
        message: "Attendance is already active",
      });
    }

    attendance.checkOut = null;
    attendance.workDuration = 0;

    await attendance.save();
    await attendance.populate("employee", EMPLOYEE_FIELDS);

    return res.status(200).json({
      success: true,
      message: "Attendance resumed successfully",
      attendance,
    });
  } catch (error) {
    return sendError(res, error);
  }
};
