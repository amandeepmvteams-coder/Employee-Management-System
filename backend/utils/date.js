// Date helpers pinned to India Standard Time (Asia/Kolkata).
// IST is a fixed UTC+05:30 offset with no DST, so all calculations are done
// with plain UTC arithmetic. This makes every helper independent of the
// server's local time zone (process.env.TZ).

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const toDate = (value) => (value instanceof Date ? value : new Date(value));

// Calendar parts of the IST day containing the given real instant.
// month is 1-12, weekday is 0 (Sunday) - 6 (Saturday).
const getISTParts = (date = new Date()) => {
  const shifted = new Date(toDate(date).getTime() + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
  };
};

// Real instant of 00:00 IST on the given calendar date (month is 1-12).
// Out-of-range day/month values roll over like Date.UTC does.
const istStartOfDate = (year, month, day) =>
  new Date(Date.UTC(year, month - 1, day) - IST_OFFSET_MS);

// Start/end instants of the IST day containing the given real instant.
const getISTDayRange = (date = new Date()) => {
  const { year, month, day } = getISTParts(date);
  const start = istStartOfDate(year, month, day);
  return { start, end: new Date(start.getTime() + DAY_MS - 1) };
};

// "Monday", "Tuesday", ... for the IST day containing the given instant.
const getISTDayName = (date = new Date()) =>
  DAY_NAMES[getISTParts(date).weekday];

// Start/end instants of an IST calendar month (month is 1-12).
const getISTMonthRange = (year, month) => {
  const start = istStartOfDate(year, month, 1);
  const nextMonthStart = istStartOfDate(year, month + 1, 1);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { start, end: new Date(nextMonthStart.getTime() - 1), daysInMonth };
};

// Parse a client-supplied date. A bare "YYYY-MM-DD" is treated as an IST
// calendar date (start of that day); anything else is parsed as an instant.
// Returns null when the value is not a valid date.
const parseISTDate = (value) => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (m) {
      const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
      const result = istStartOfDate(y, mo, d);
      const check = getISTParts(result);
      if (check.year !== y || check.month !== mo || check.day !== d) return null;
      return result;
    }
  }
  const result = toDate(value);
  return Number.isNaN(result.getTime()) ? null : result;
};

// Combine the IST calendar day containing `date` with a wall-clock "HH:MM"
// (or "HH:MM:SS") in IST. Returns null if the time string is invalid.
const combineISTDateAndTime = (date, time) => {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(time).trim());
  if (!m) return null;
  const [h, min, s] = [Number(m[1]), Number(m[2]), Number(m[3] || 0)];
  if (h > 23 || min > 59 || s > 59) return null;
  const { start } = getISTDayRange(date);
  return new Date(start.getTime() + ((h * 60 + min) * 60 + s) * 1000);
};

// Parse a checkIn/checkOut value: "HH:MM" (combined with the IST day of
// `date`) or an ISO/Date value. Returns undefined for undefined, null for
// null/"" (explicit clear), a Date otherwise; throws on invalid input.
const parseISTTimeOnDate = (value, date) => {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value === "string" && /^\d{1,2}:\d{2}(:\d{2})?$/.test(value.trim())) {
    const result = combineISTDateAndTime(date, value);
    if (!result) throw new Error(`Invalid time: ${value}`);
    return result;
  }
  const result = toDate(value);
  if (Number.isNaN(result.getTime())) throw new Error(`Invalid time: ${value}`);
  return result;
};

module.exports = {
  IST_OFFSET_MS,
  DAY_MS,
  DAY_NAMES,
  getISTParts,
  istStartOfDate,
  getISTDayRange,
  getISTDayName,
  getISTMonthRange,
  parseISTDate,
  combineISTDateAndTime,
  parseISTTimeOnDate,
};
