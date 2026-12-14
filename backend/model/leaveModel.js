const mongoose = require("mongoose");

const LEAVE_TYPES = ["Sick", "Casual", "Paid", "Unpaid", "HalfDay", "Other"];
const LEAVE_STATUSES = ["Pending", "Approved", "Rejected"];

const leaveSchema = new mongoose.Schema(
  {
    employee: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    leaveType: {
      type: String,
      enum: LEAVE_TYPES,
      required: true,
    },
    startDate: Date,
    endDate: Date,

    startTime: String,
    endTime: String,
    reason: {
      type: String,
      default: "",
    },
    // Number of leave days excluding weekly offs (0.5 for HalfDay)
    totalDays: {
      type: Number,
      min: 0,
    },
    status: {
      type: String,
      enum: LEAVE_STATUSES,
      default: "Pending",
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    approvedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

// Mongoose 9: no `next` in hooks — throw to fail validation.
leaveSchema.pre("validate", function () {
  if (this.leaveType === "HalfDay") {
    if (!this.startDate || !this.startTime || !this.endTime) {
      throw new Error("Half Day leave requires date, start time and end time");
    }
  } else if (this.leaveType) {
    if (!this.startDate || !this.endDate) {
      throw new Error("Leave requires start date and end date");
    }
    if (this.endDate < this.startDate) {
      throw new Error("End date cannot be before start date");
    }
  }
});

const Leave = mongoose.model("Leave", leaveSchema);
Leave.LEAVE_TYPES = LEAVE_TYPES;
Leave.LEAVE_STATUSES = LEAVE_STATUSES;
module.exports = Leave;
