import { useContext, useEffect, useRef, useState } from "react";
import axios from "axios";
import { ModalContext } from "../context/modalContext";
import { toast } from "sonner";

// Leave dates are stored as IST start-of-day instants, so the calendar date
// must be read in Asia/Kolkata (toISOString() would shift it a day back).
const istDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
});
const toISTDateInput = (value) => {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : istDateFormatter.format(d);
};

const buildInitialForm = (editLeave, loggedInUser) => {
  const isAdmin = loggedInUser?.role === "admin";
  if (!editLeave) {
    return {
      employee: isAdmin ? "" : loggedInUser?._id || "",
      leaveType: "",
      startDate: "",
      endDate: "",
      startTime: "",
      endTime: "",
      reason: "",
    };
  }
  return {
    employee: !isAdmin
      ? loggedInUser?._id || ""
      : editLeave.employee && typeof editLeave.employee === "object"
        ? editLeave.employee._id || ""
        : editLeave.employee || "",
    leaveType: editLeave.leaveType || "",
    startDate: toISTDateInput(editLeave.startDate),
    endDate: toISTDateInput(editLeave.endDate),
    startTime: editLeave.startTime || "",
    endTime: editLeave.endTime || "",
    reason: editLeave.reason || "",
  };
};

const AddLeave = () => {
  const {
    setOpenAddLeaveForm,
    setRefreshEmployee,
    editLeave,
    loggedInUser,
    setEditLeave,
  } = useContext(ModalContext);

  const token = localStorage.getItem("token");
  const formRef = useRef(null);
  const role = loggedInUser?.role;
  const isAdmin = role === "admin";

  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(false);

  // The modal is mounted only while open, so initialise straight from the
  // leave being edited (no sync effect needed).
  const [formData, setFormData] = useState(() =>
    buildInitialForm(editLeave, loggedInUser),
  );

  const today = toISTDateInput(new Date());
  // Employees cannot apply for past dates; admins may record past leaves.
  const minDate = !editLeave && !isAdmin ? today : undefined;

  const handleChange = (e) => {
    setFormData((prev) => ({
      ...prev,
      [e.target.name]: e.target.value,
    }));
  };

  useEffect(() => {
    if (role !== "admin") return;
    let ignore = false;

    const fetchEmployees = async () => {
      try {
        const res = await axios.get(
          `${import.meta.env.VITE_BACKEND_URL}/api/v1/employee`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          },
        );
        if (ignore) return;
        setEmployees(res.data.employees || []);
      } catch (error) {
        if (ignore) return;
        toast.error(
          error?.response?.data?.message || "Failed to fetch employees",
        );
      }
    };

    fetchEmployees();
    return () => {
      ignore = true;
    };
  }, [role, token]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (formRef.current && !formRef.current.contains(event.target)) {
        setOpenAddLeaveForm(false);
        setEditLeave(null);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [setOpenAddLeaveForm, setEditLeave]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!loggedInUser) return;

    const isHalfDay = formData.leaveType === "HalfDay";
    if (!formData.startDate) {
      toast.error("Start date is required");
      return;
    }
    if (isHalfDay) {
      if (!formData.startTime || !formData.endTime) {
        toast.error("Start time and End time are required");
        return;
      }
      if (formData.endTime <= formData.startTime) {
        toast.error("End time must be after start time");
        return;
      }
    } else {
      if (!formData.endDate) {
        toast.error("End date is required");
        return;
      }
      if (formData.endDate < formData.startDate) {
        toast.error("End date cannot be before start date");
        return;
      }
    }

    const payload = {
      ...formData,
      // Non-admins can only apply for themselves (backend enforces it too).
      employee: isAdmin ? formData.employee : loggedInUser._id,
      endDate: isHalfDay ? "" : formData.endDate,
      startTime: isHalfDay ? formData.startTime : "",
      endTime: isHalfDay ? formData.endTime : "",
    };
    setLoading(true);

    try {
      const res = editLeave
        ? await axios.put(
            `${import.meta.env.VITE_BACKEND_URL}/api/v1/leave/${editLeave._id}`,
            payload,
            {
              headers: {
                Authorization: `Bearer ${token}`,
              },
            },
          )
        : await axios.post(
            `${import.meta.env.VITE_BACKEND_URL}/api/v1/leave/add-leave`,
            payload,
            {
              headers: {
                Authorization: `Bearer ${token}`,
              },
            },
          );

      toast.success(
        res.data?.message || (editLeave ? "Leave updated" : "Leave applied"),
      );
      setFormData(buildInitialForm(null, loggedInUser));
      setRefreshEmployee((prev) => !prev);
      setEditLeave(null);
      setOpenAddLeaveForm(false);
    } catch (error) {
      toast.error(
        error?.response?.data?.message ||
          (editLeave ? "Failed to update leave" : "Failed to apply leave"),
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div
        ref={formRef}
        className="w-full max-w-2xl bg-white rounded-xl shadow-xl p-4 sm:p-6 max-h-[90vh] overflow-y-auto"
      >
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-xl sm:text-2xl font-bold text-gray-800">
            {editLeave ? "Edit Leave" : "Apply Leave"}
          </h2>

          <button
            onClick={() => {
              setEditLeave(null);
              setOpenAddLeaveForm(false);
            }}
            className="text-gray-500 cursor-pointer hover:text-red-500 text-xl"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Employee */}
          <div>
            <label className="block text-sm font-medium mb-2">Employee</label>
            {isAdmin ? (
              <select
                name="employee"
                value={formData.employee}
                onChange={handleChange}
                required
                className="w-full border border-gray-300 cursor-pointer rounded-lg px-4 py-3 focus:ring-2 focus:ring-blue-500 focus:outline-none"
              >
                <option value="">Select Employee</option>

                {employees.map((employee) => (
                  <option key={employee._id} value={employee._id}>
                    {employee.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={loggedInUser?.name || ""}
                disabled
                className="w-full border border-gray-300 rounded-lg px-4 py-3 bg-gray-100 cursor-not-allowed"
              />
            )}
          </div>

          {/* Leave Type */}
          <div>
            <label className="block text-sm font-medium mb-2">Leave Type</label>

            <select
              name="leaveType"
              value={formData.leaveType}
              onChange={handleChange}
              required
              className="w-full border border-gray-300 cursor-pointer rounded-lg px-4 py-3 focus:ring-2 focus:ring-blue-500 focus:outline-none"
            >
              <option value="">Select Leave Type</option>
              <option value="Sick">Sick</option>
              <option value="Casual">Casual</option>
              <option value="Paid">Paid</option>
              <option value="Unpaid">Unpaid</option>
              <option value="HalfDay">Half Day</option>
              <option value="Other">Other</option>
            </select>
          </div>

          {/* Dates */}
          {formData.leaveType === "HalfDay" ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium mb-2">
                  Start Date
                </label>

                <input
                  type="date"
                  name="startDate"
                  value={formData.startDate}
                  onChange={handleChange}
                  min={minDate}
                  required
                  className="w-full border border-gray-300  rounded-lg px-4 py-3 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-2">
                  Start Time
                </label>

                <input
                  type="time"
                  name="startTime"
                  value={formData.startTime}
                  onChange={handleChange}
                  required
                  className="w-full border border-gray-300 rounded-lg px-4 py-3 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">
                  End Time
                </label>

                <input
                  type="time"
                  name="endTime"
                  value={formData.endTime}
                  onChange={handleChange}
                  required
                  className="w-full border border-gray-300 rounded-lg px-4 py-3 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-2">
                  Start Date
                </label>

                <input
                  type="date"
                  name="startDate"
                  value={formData.startDate}
                  onChange={handleChange}
                  min={minDate}
                  required
                  className="w-full border border-gray-300 rounded-lg px-4 py-3 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">
                  End Date
                </label>

                <input
                  type="date"
                  name="endDate"
                  value={formData.endDate}
                  onChange={handleChange}
                  min={formData.startDate || minDate}
                  required
                  className="w-full border border-gray-300 rounded-lg px-4 py-3 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>
            </div>
          )}

          {/* Reason */}
          <div>
            <label className="block text-sm font-medium mb-2">Reason</label>

            <textarea
              rows={4}
              name="reason"
              value={formData.reason}
              onChange={handleChange}
              placeholder="Enter leave reason..."
              className="w-full border border-gray-300 rounded-lg p-3 resize-none focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
          </div>

          {/* Buttons */}
          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={() => {
                setEditLeave(null);
                setOpenAddLeaveForm(false);
              }}
              className="w-full sm:w-1/2 border border-gray-300 py-3 cursor-pointer rounded-lg hover:bg-gray-100 transition"
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={loading}
              className={`w-full sm:w-1/2 cursor-pointer ${editLeave ? "bg-green-600 hover:bg-green-700" : "bg-blue-600  hover:bg-blue-700"}  disabled:opacity-50 text-white py-3 rounded-lg transition`}
            >
              {loading
                ? "Saving..."
                : editLeave
                  ? "Update Leave"
                  : "Apply Leave"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default AddLeave;
