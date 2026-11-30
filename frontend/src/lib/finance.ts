export const rupees = (amount: string) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(Number(amount));

export const indiaToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
export const monthLabel = (month: string) => new Date(`${month}-01T12:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
export const monthDate = (month: string) => indiaToday().startsWith(month) ? indiaToday() : `${month}-01`;
export const previousMonth = (date: string) => {
  const [year, month] = date.slice(0, 7).split("-").map(Number);
  return month > 1 ? `${year}-${String(month - 1).padStart(2, "0")}` : `${year - 1}-12`;
};

export interface Expense {
  id: string;
  expense_date: string;
  description: string;
  amount: string;
  bill_filename: string | null;
  company_id?: string | null;
  company_name?: string | null;
  cost_type?: "Operating" | "Payroll";
  source?: "Manual" | "Payroll";
  payroll_id?: string | null;
  revision: number;
  created_at: string;
}

export interface ExpensePage {
  items: Expense[];
  month: string;
  total_amount: string;
  payroll_amount?: string;
  operating_amount?: string;
  salary_cash_amount?: string;
  total: number;
  page: number;
  page_size: number;
}

export interface ServiceChargeEntry { invoice_id: string; invoice_number: string; company_id: string | null; company_name: string; invoice_date: string; service_month: string; revision: number; amount: string }

export interface ProfitLoss {
  payroll_cost: string; operating_expenses: string; salary_cash_expenses: string; missing_payroll_companies: number;
  month: string;
  revenue: string;
  service_charge_income: string;
  service_charge_entries: ServiceChargeEntry[];
  expenses: string;
  profit_loss: string;
  invoice_count: number;
  expense_count: number;
  unpaid_invoice_amount: string;
  unpaid_invoice_count: number;
  unassigned_invoice_count: number;
  unassigned_invoice_revenue: string;
}
