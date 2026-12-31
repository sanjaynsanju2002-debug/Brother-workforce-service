// The QR in public/BWS-Attendance-QR.png encodes this same public link.
export const employeeLoginUrl = "https://brothers-workforce-attendance.onrender.com/?portal=employee";

export function isEmployeeLoginLink(search: string) {
  return new URLSearchParams(search).get("portal") === "employee";
}
