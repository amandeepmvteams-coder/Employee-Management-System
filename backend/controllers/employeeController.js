const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const User = require("../model/userModel");
const Leave = require("../model/leaveModel");
const Attendance = require("../model/attendanceModel");
const { getISTDayRange } = require("../utils/date");
const Tasks = require("../model/taskModel");

// Map Mongoose errors to client-facing status codes.
const errorStatus = (error) => {
  if (error?.name === "ValidationError" || error?.name === "CastError") return 400;
  if (error?.code === 11000) return 409;
  return 500;
};

const WEEK_DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const LIMITED_EMPLOYEE_FIELDS =
  "_id name email profilePhoto department designation";
const MAX_SEARCH_LENGTH = 100;
const MAX_PAGE_LIMIT = 100;
const MIN_PASSWORD_LENGTH = 6;

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeEmail = (email) =>
  typeof email === "string" ? email.trim().toLowerCase() : email;

const isValidWeeklyOffs = (weeklyOffs) =>
  Array.isArray(weeklyOffs) &&
  weeklyOffs.every((day) => WEEK_DAYS.includes(day));

const toPositiveInt = (value) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};

exports.addEmployee = async (req, res) => {
  try {
    const {
      name,
      password,
      profilePhoto,
      phone,
      department,
      designation,
      status,
      dateOfBirth,
      address,
      gender,
      weeklyOffs,
    } = req.body;
    const email = normalizeEmail(req.body.email);

    if (
      !name ||
      !email ||
      !password ||
      !profilePhoto ||
      !phone ||
      !department ||
      !status ||
      !designation ||
      !dateOfBirth ||
      !address ||
      !gender
    ) {
      return res.status(400).json({
        message: "Please fill all required fields",
      });
    }

    if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({
        message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters`,
      });
    }

    if (weeklyOffs !== undefined && !isValidWeeklyOffs(weeklyOffs)) {
      return res.status(400).json({
        message: "weeklyOffs must be an array of valid week days",
      });
    }

    const existingEmployee = await User.findOne({ email });

    if (existingEmployee) {
      return res.status(409).json({
        message: "User already exists",
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const employee = await User.create({
      name,
      email,
      password: hashedPassword,
      profilePhoto,
      phone,
      department,
      designation,
      status,
      dateOfBirth,
      address,
      gender,
      weeklyOffs,
      role: "employee",
    });

    employee.password = undefined;

    res.status(201).json({
      message: "Employee added successfully",
      employee,
    });
  } catch (error) {
    res.status(errorStatus(error)).json({
      message: errorStatus(error) === 500 ? "Server Error" : error.message,
    });
  }
};

exports.updateEmployee = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid employee id" });
    }

    const {
      name,
      password,
      profilePhoto,
      phone,
      department,
      designation,
      status,
      dateOfBirth,
      address,
      gender,
      weeklyOffs,
    } = req.body;
    const email = normalizeEmail(req.body.email);

    const employee = await User.findById(id);

    if (!employee) {
      return res.status(404).json({
        message: "Employee not found",
      });
    }

    if (weeklyOffs !== undefined && !isValidWeeklyOffs(weeklyOffs)) {
      return res.status(400).json({
        message: "weeklyOffs must be an array of valid week days",
      });
    }

    // Password is optional on update: empty/missing keeps the current one.
    const hasNewPassword =
      password !== undefined && password !== null && password !== "";
    if (
      hasNewPassword &&
      (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH)
    ) {
      return res.status(400).json({
        message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters`,
      });
    }

    if (email && email !== employee.email) {
      const existingEmployee = await User.findOne({ email });

      if (existingEmployee) {
        return res.status(409).json({
          message: "Email already in use",
        });
      }
    }

    // Required fields: only replace when a non-empty value is given.
    if (name) employee.name = name;
    if (email) employee.email = email;
    if (status) employee.status = status;
    // Optional fields: allow clearing them with "" / null.
    if (profilePhoto !== undefined) employee.profilePhoto = profilePhoto ?? "";
    if (phone !== undefined) employee.phone = phone;
    if (department !== undefined) employee.department = department;
    if (designation !== undefined) employee.designation = designation;
    if (dateOfBirth !== undefined) employee.dateOfBirth = dateOfBirth || null;
    if (address !== undefined) employee.address = address;
    if (gender !== undefined) employee.gender = gender || undefined;
    if (weeklyOffs !== undefined) employee.weeklyOffs = weeklyOffs;

    if (hasNewPassword) {
      employee.password = await bcrypt.hash(password, 10);
    }

    await employee.save();

    employee.password = undefined;

    res.status(200).json({
      message: "Employee updated successfully",
      employee,
    });
  } catch (error) {
    res.status(errorStatus(error)).json({
      message: errorStatus(error) === 500 ? "Server Error" : error.message,
    });
  }
};

exports.deleteEmployee = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid employee id" });
    }

    if (req.user && req.user._id.toString() === id) {
      return res.status(400).json({
        message: "You cannot delete your own account",
      });
    }

    const employee = await User.findById(id);
    if (!employee) {
      return res.status(404).json({
        message: "employee not found",
      });
    }

    if (employee.role === "admin") {
      return res.status(403).json({
        message: "Admin accounts cannot be deleted",
      });
    }

    await User.deleteOne({ _id: employee._id });

    // Cascade: remove the employee's attendance and leave records and
    // unassign them from tasks (their comments are kept).
    await Promise.all([
      Attendance.deleteMany({ employee: employee._id }),
      Leave.deleteMany({ employee: employee._id }),
      Tasks.updateMany(
        { assignTo: employee._id },
        { $pull: { assignTo: employee._id } },
      ),
    ]);

    res.status(200).json({
      message: "Employee deleted Succesfully",
    });
  } catch (error) {
    res.status(errorStatus(error)).json({
      message: errorStatus(error) === 500 ? "Server Error" : error.message,
    });
  }
};

exports.fetchEmployeeOnly = async (req, res) => {
  try {
    const page = toPositiveInt(req.query.page);
    const requestedLimit = toPositiveInt(req.query.limit);
    const limit = requestedLimit ? Math.min(requestedLimit, MAX_PAGE_LIMIT) : null;
    const rawSearch =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    const search = rawSearch.slice(0, MAX_SEARCH_LENGTH);
    const isAdmin = req.user?.role === "admin";

    const filter = {
      role: "employee",
      status: {
        $ne: "Inactive",
      },
    };

    if (search) {
      const pattern = escapeRegex(search);
      filter.$or = [
        { name: { $regex: pattern, $options: "i" } },
        { email: { $regex: pattern, $options: "i" } },
      ];
    }

    const totalEmployees = await User.countDocuments(filter);

    let query = User.find(filter)
      .select(isAdmin ? "-password" : LIMITED_EMPLOYEE_FIELDS)
      .sort({ createdAt: -1 });

    if (page && limit) {
      query = query.skip((page - 1) * limit).limit(limit);
    }

    const employees = await query.lean();
    const totalPages = page && limit ? Math.ceil(totalEmployees / limit) : 0;

    res.status(200).json({
      totalEmployees,
      employees,
      pagination:
        page && limit
          ? {
              totalEmployees,
              currentPage: page,
              totalPages,
              limit,
              hasNextPage: page < totalPages,
              hasPrevPage: page > 1,
            }
          : null,
    });
  } catch (error) {
    res.status(errorStatus(error)).json({
      message: errorStatus(error) === 500 ? "Server Error" : error.message,
    });
  }
};

exports.fetchDashboard = async (req, res) => {
  try {
    const { start, end } = getISTDayRange();

    const oneMonthAgo = new Date(start);
    oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);

    const [
      recentEmployees,
      todayPresent,
      leaveAttendanceIds,
      approvedLeaveIds,
      CountNewEmployees,
      totalEmployees,
      recentTasks,
    ] = await Promise.all([
      User.find({ role: "employee" })
        .select("-password")
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),

      Attendance.countDocuments({
        status: "Present",
        date: { $gte: start, $lte: end },
      }),

      Attendance.distinct("employee", {
        status: "Leave",
        date: { $gte: start, $lte: end },
      }),

      Leave.distinct("employee", {
        status: "Approved",
        $or: [
          // Multi-day leave covering today
          { startDate: { $lte: end }, endDate: { $gte: start } },
          // HalfDay (endDate null/missing) on today
          {
            endDate: null,
            startDate: { $gte: start, $lte: end },
          },
        ],
      }),

      User.countDocuments({
        role: "employee",
        createdAt: { $gte: oneMonthAgo },
      }),
      User.countDocuments({
        role: "employee",
        status: { $ne: "Inactive" },
      }),
      Tasks.find({})
        .sort({ createdAt: -1 })
        .limit(5)
        .populate(
          "assignTo createdBy comments.user",
          "name role email profilePhoto",
        )
        .lean(),
    ]);

    const onLeaveToday = new Set(
      [...leaveAttendanceIds, ...approvedLeaveIds].map((id) => id.toString()),
    ).size;

    res.status(200).json({
      success: true,
      recentEmployees,
      CountNewEmployees,
      onLeaveToday,
      todayPresent,
      totalEmployees,
      recentTasks,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server Error",
    });
  }
};

exports.employeeDetails = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid employee id" });
    }

    if (req.user?.role !== "admin" && req.user?._id.toString() !== id) {
      return res.status(403).json({
        message: "You are not allowed to view this employee",
      });
    }

    const employee = await User.findById(id).select("-password").lean();
    if (!employee) {
      return res.status(404).json({
        message: "employee not found",
      });
    }
    res.status(200).json(employee);
  } catch (error) {
    res.status(errorStatus(error)).json({
      message: errorStatus(error) === 500 ? "Server Error" : error.message,
    });
  }
};

exports.fetchEmpoyeeCountByDepartment = async (req, res) => {
  try {
    const departmentStats = await User.aggregate([{
        $match: {
          role: "employee",
          status: {
            $ne: "Inactive"
          },
        },
      },
      {
        $group: {
          _id: "$department",
          totalEmployees: {
            $sum: 1
          },
        },
      },
      {
        $project: {
          _id: 0,
          department: "$_id",
          totalEmployees: 1,
        },
      },
      {
        $sort: {
          totalEmployees: -1,
        },
      },
    ]);
    res.status(200).json({
      message: "Succesfully Fetch Employee By Department",
      departmentStats,
    });
  } catch (error) {
    res.status(errorStatus(error)).json({
      message: errorStatus(error) === 500 ? "Server Error" : error.message,
    });
  }
};

exports.employeeCount = async (req, res) => {
  try {
    const employeeCount = await User.countDocuments({
      role: 'employee',
      status: {
        $ne: 'Inactive'
      }
    })

    res.status(200).json(
      employeeCount
    )
  } catch (error) {
    res.status(errorStatus(error)).json({
      message: errorStatus(error) === 500 ? "Server Error" : error.message,
    });
  }
}