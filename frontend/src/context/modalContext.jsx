import { createContext, useMemo, useState } from "react";

const readStoredUser = () => {
  try {
    const raw = localStorage.getItem("user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

// eslint-disable-next-line react-refresh/only-export-components
export const ModalContext = createContext();
export const ModalProvider = ({ children }) => {
  const [dark, setDark] = useState(false);
  const [isAddEmployeeOpen, setIsAddEmployeeOpen] = useState(false);
  const [error, setError] = useState("");
  const [refreshEmployee, setRefreshEmployee] = useState(false);
  const [refreshAttendance, setRefreshAttendance] = useState(false);
  const [isNavOpen, setIsNavOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState(null);
  const [editingTask, setEditingTask] = useState(null);
  const [openAddTaskForm, setOpenAddTaskForm] = useState(false);
  const [openAddAttendanceForm, setOpenAddAttendanceForm] = useState(false);
  const [openAddLeaveForm, setOpenAddLeaveForm] = useState(false);
  const [editLeave, setEditLeave] = useState(null);
  const [loggedInUser, setLoggedInUser] = useState(readStoredUser);

  const value = useMemo(
    () => ({
      loggedInUser,
      setLoggedInUser,
      isAddEmployeeOpen,
      setIsAddEmployeeOpen,
      isNavOpen,
      setIsNavOpen,
      editingEmployee,
      setEditingEmployee,
      refreshEmployee,
      setRefreshEmployee,
      openAddTaskForm,
      setOpenAddTaskForm,
      editingTask,
      setEditingTask,
      error,
      setError,
      openAddAttendanceForm,
      setOpenAddAttendanceForm,
      refreshAttendance,
      setRefreshAttendance,
      dark,
      setDark,
      openAddLeaveForm,
      setOpenAddLeaveForm,
      editLeave,
      setEditLeave,
    }),
    [
      loggedInUser,
      isAddEmployeeOpen,
      isNavOpen,
      editingEmployee,
      refreshEmployee,
      openAddTaskForm,
      editingTask,
      error,
      openAddAttendanceForm,
      refreshAttendance,
      dark,
      openAddLeaveForm,
      editLeave,
    ],
  );

  return (
    <ModalContext.Provider value={value}>{children}</ModalContext.Provider>
  );
};
