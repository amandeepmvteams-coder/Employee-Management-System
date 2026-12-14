import { useState } from "react";
import axios from "axios";
import { useContext } from "react";
import { ModalContext } from "../context/modalContext";
import { useRef } from "react";
import { useEffect } from "react";
import { toast } from "sonner";

// Statuses that carry no check-in/check-out times.
const NO_TIME_STATUSES = ["Absent", "Leave"];

const AddAttendance = () => {
  const { setOpenAddAttendanceForm, setRefreshAttendance } =
    useContext(ModalContext);
  const token = localStorage.getItem("token");
  const [employees, setEmployees] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const formRef = useRef(null);
  const [formData, setFormData] = useState({
    employee: "",
    date: "",
    checkIn: "",
    checkOut: "",
    status: "Present",
    leaveType: "",
  });
  const showTimes = !NO_TIME_STATUSES.includes(formData.status);

  useEffect(() => {
    let ignore = false;

    const fetchEmployees = async () => {
      try {
        const response = await axios.get(
          `${import.meta.env.VITE_BACKEND_URL}/api/v1/employee`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          },
        );
        if (ignore) return;
        setEmployees(response.data?.employees || []);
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
  }, [token]);

  const handleChange = (e) => {
    const { name, value } = e.target;

    setFormData((prev) => ({
      ...prev,
      [name]: value,
      ...(name === "status" && value !== "Leave" ? { leaveType: "" } : {}),
      ...(name === "status" && NO_TIME_STATUSES.includes(value)
        ? { checkIn: "", checkOut: "" }
        : {}),
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    const attendanceData = {
      employee: formData.employee,
      date: formData.date,
      status: formData.status,
    };

    if (showTimes) {
      // Backend contract: "HH:MM" strings, combined with the date in IST.
      if (formData.checkOut && !formData.checkIn) {
        toast.error("Check-out requires a check-in time");
        return;
      }
      if (
        formData.checkIn &&
        formData.checkOut &&
        formData.checkOut <= formData.checkIn
      ) {
        toast.error("Check-out must be after check-in");
        return;
      }
      if (formData.checkIn) attendanceData.checkIn = formData.checkIn;
      if (formData.checkOut) attendanceData.checkOut = formData.checkOut;
    }

    if (formData.status === "Leave" && formData.leaveType) {
      attendanceData.leaveType = formData.leaveType;
    }

    setSubmitting(true);
    try {
      const res = await axios.post(
        `${import.meta.env.VITE_BACKEND_URL}/api/v1/attendance/add-attendance`,
        attendanceData,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );

      toast.success(res.data?.message || "Attendance added");
      setRefreshAttendance((prev) => !prev);
      setOpenAddAttendanceForm(false);
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to add attendance");
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    const clickOutsideFunction = (event) => {
      if (formRef.current && !formRef.current.contains(event.target)) {
        setOpenAddAttendanceForm(false);
        //   setEditingEmployee(null);
      }
    };

    document.addEventListener("mousedown", clickOutsideFunction);

    return () => {
      document.removeEventListener("mousedown", clickOutsideFunction);
    };
  }, [setOpenAddAttendanceForm]);

  return (
    <div
      ref={formRef}
      className="max-w-lg mx-auto bg-white rounded-xl min-h-150 shadow-md p-6"
    >
      <h2 className="text-2xl font-bold mb-6">Add Attendance</h2>

      <form onSubmit={handleSubmit} className="space-y-10">
        {/* Employee ID */}
        <div>
          <label className="block text-sm font-medium mb-2">Employee</label>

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
        </div>
        {/* Date */}
        <div>
          <label className="block text-sm font-medium mb-2">Date</label>

          <input
            type="date"
            name="date"
            value={formData.date}
            onChange={handleChange}
            className="w-full border border-gray-300  rounded-lg px-4 py-2"
            required
          />
        </div>

        {/* Status */}

        <div>
          <label className="block text-sm font-medium mb-2">Status</label>
          <select
            name="status"
            value={formData.status}
            onChange={handleChange}
            className="w-full border border-gray-300 cursor-pointer rounded-lg px-4 py-2"
          >
            <option value="Present">Present</option>
            <option value="Absent">Absent</option>
            <option value="Leave">Leave</option>
          </select>
        </div>

        {/* Check In & Check Out */}
        {showTimes && (
          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-2">Check In</label>
              <input
                type="time"
                name="checkIn"
                value={formData.checkIn}
                onChange={handleChange}
                className="w-full border border-gray-300 rounded-lg px-4 py-2"
              />
            </div>

            <div>
              <label className="block text-sm font-medium mb-2">Check Out</label>
              <input
                type="time"
                name="checkOut"
                value={formData.checkOut}
                onChange={handleChange}
                className="w-full border border-gray-300 rounded-lg px-4 py-2"
              />
            </div>
          </div>
        )}

        {/* Leave Type */}
        {formData.status === "Leave" && (
          <div>
            <label className="block text-sm font-medium mb-2">Leave Type</label>
            <select
              name="leaveType"
              value={formData.leaveType}
              onChange={handleChange}
              className="w-full border border-gray-300 cursor-pointer rounded-lg px-4 py-2"
            >
              <option value="">Select Leave Type</option>
              <option value="Sick">Sick Leave</option>
              <option value="Casual">Casual Leave</option>
              <option value="Paid">Paid Leave</option>
              <option value="Unpaid">Unpaid Leave</option>
              <option value="HalfDay">Half Day</option>
              <option value="Other">Others</option>
            </select>
          </div>
        )}

        {/* Submit */}
        <div className="flex justify-around items-center">
          <button
            type="button"
            onClick={() => setOpenAddAttendanceForm(false)}
            className=" bg-blue-500 text-white px-8 py-3 rounded-lg cursor-pointer hover:bg-blue-600 transition"
          >
            cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className=" cursor-pointer disabled:opacity-50 bg-green-500 text-white px-8 py-3 rounded-lg hover:bg-green-600 transition"
          >
            {submitting ? "Saving..." : "Add"}
          </button>
        </div>
      </form>
    </div>
  );
};

export default AddAttendance;
