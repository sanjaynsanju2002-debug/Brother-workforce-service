type AdminTab = readonly [key: string, label: string];
type AdminSubsection = { id: string; label: string; tabs: readonly AdminTab[] };
type AdminGroup = { label: string } & ({ tabs: readonly AdminTab[] } | { sections: readonly AdminSubsection[] });

const financeSections: readonly AdminSubsection[] = [
  { id: "billing", label: "Billing", tabs: [["quotations", "Quotations & terms"], ["invoices", "Invoices"]] },
  { id: "payroll", label: "Payroll & salaries", tabs: [["payroll", "Payroll"], ["salary-payments", "Salary Payments"], ["salary-slips", "Salary Slips"]] },
  { id: "expenses-and-cash", label: "Expenses & cash", tabs: [["expenses", "Expenses"], ["banking", "Bank Transactions"], ["cash-planning", "Cash planning"]] },
  { id: "reports", label: "Reports & accounting", tabs: [["profit-loss", "Profit & Loss"], ["balance-sheet", "Balance Sheet"], ["company-profitability", "Company Profitability"], ["accounting", "Accounting"], ["monthly-review", "Monthly review"]] },
];

export const adminGroups: readonly AdminGroup[] = [
  { label: "Your day", tabs: [["daily-work", "Today’s work"], ["overview", "Overview"], ["arna", "Arna · Admin assistant"]] },
  { label: "Recruitment", tabs: [["workers", "Worker Applications"], ["talents", "Talent Bank"], ["requests", "Company Enquiries"], ["requirements", "Staffing Requirements"], ["jobs", "Job Postings"], ["shortlists", "Shortlists"], ["recruitment", "Recruitment Progress"]] },
  { label: "Workforce", tabs: [["employee-services", "Employee services"], ["workforce", "Company Workforce"], ["attendance", "Attendance Tracker"], ["attendance-access", "Attendance Access"], ["workforce-operations", "Workforce Operations"], ["client-attendance", "Client attendance verification"], ["documents", "Documents & Reminders"], ["clients", "Clients"]] },
  { label: "Finance", sections: financeSections },
  { label: "Administration", tabs: [["business-documents", "Documents"], ["email", "Email Settings"], ["activity", "Staff Activity"], ["security", "Security"]] },
];
export function groupTabs(group: AdminGroup): readonly AdminTab[] {
  return "sections" in group ? group.sections.flatMap(section => section.tabs) : group.tabs;
}

export function allowedTab(role: string | undefined, tab: string) {
  if (tab === "client-attendance") return role === "client";
  if (role === "client") return false;
  if (tab === "workforce-operations" || tab === "business-documents") return role === "owner";
  if (role === "owner") return true;
  if (!role) return false;
  if (["attendance-access", "accounting", "balance-sheet", "banking", "arna", "daily-work", "monthly-review", "quotations", "cash-planning", "employee-services"].includes(tab)) return false;
  if (tab === "security") return true;
  if (role === "attendance") return tab === "attendance";
  if (role === "finance") return financeSections.some(section => section.tabs.some(([key]) => key === tab)) || tab === "attendance";
  if (["operator", "viewer"].includes(role)) return ["workers", "talents", "requests", "requirements", "jobs", "shortlists", "recruitment", "workforce", "attendance", "documents", "clients"].includes(tab);
  return role === "recruiter" && ["workers", "talents", "requests", "requirements", "jobs", "shortlists", "recruitment", "documents"].includes(tab);
}
