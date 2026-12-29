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
  source?: "Manual" | "Payroll" | "Bank";
  month?: string;
  vendor_name?: string;
  due_date?: string | null;
  payments_tracked?: boolean;
  payments?: { id: string; amount: string; payment_date: string; method: string; reference: string; voided_at?: string | null; void_reason?: string }[];
  paid_amount?: string;
  balance_due?: string;
  payment_status?: string;
  payroll_id?: string | null;
  statutory_type?: "GST" | "ESIC" | null;
  revision: number;
  created_at: string;
}

export interface ExpensePage {
  items: Expense[];
  month: string;
  total_amount: string;
  unpaid_amount?: string; unpaid_count?: number; overdue_count?: number; legacy_count?: number;
  payroll_amount?: string;
  operating_amount?: string;
  salary_cash_amount?: string;
  total: number;
  page: number;
  page_size: number;
}

export interface ServiceChargeEntry { invoice_id: string; invoice_number: string; company_id: string | null; company_name: string; invoice_date: string; service_month: string; revision: number; amount: string }

export interface ManagementActivity {
  start_date: string | null;
  end_date: string;
  fully_paid_invoices: string;
  fully_paid_count: number;
  invoice_gst: string;
  invoice_esic: string;
  received_in_period: string;
  other_income: string;
  gst_paid: string;
  esic_paid: string;
  salaries_paid: string;
  manual_expenses: string;
  bank_charges: string;
  categorized_expenses?: string;
  total_income: string;
  total_expenses: string;
  result: string;
  undated_paid_invoices: number;
  undated_paid_total: string;
  invoices: { invoice_id: string; invoice_number: string; company_name: string; paid_on: string;
    invoice_total: string; gst_billed: string; esic_billed: string; service_charge: string }[];
}

export interface ProfitLoss {
  management?: ManagementActivity | null;
  bank_categories?: { code: number; name: string; kind: "Income" | "Expense"; amount: string }[];
  salary_payments_recorded: string;
  payroll_shortfall: string;
  service_charges_after_shortfall: string;
  payroll_cost: string; operating_expenses: string; salary_cash_expenses: string; missing_payroll_companies: number;
  month: string;
  revenue: string;
  invoice_revenue?: string; other_income?: string;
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
