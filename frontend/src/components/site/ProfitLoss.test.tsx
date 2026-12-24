import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it } from "vitest";
import ProfitLoss from "./ProfitLoss";
import CompanyProfitability, { ProfitComparison } from "../operations/CompanyProfitability";
import { indiaToday } from "@/lib/finance";

it("shows service-charge income separately from total revenue and net profit, with saved invoice details", () => {
  const month = indiaToday().slice(0, 7);
  const client = new QueryClient();
  const report = { month, revenue: "1100.00", service_charge_income: "100.00", expenses: "1020.00", payroll_cost: "1000.00", operating_expenses: "20.00", salary_cash_expenses: "0.00", profit_loss: "80.00", invoice_count: 1, expense_count: 1, missing_payroll_companies: 0, unassigned_invoice_count: 0, unassigned_invoice_revenue: "0.00", unpaid_invoice_amount: "1298.00", unpaid_invoice_count: 1, service_charge_entries: [{ invoice_id: "invoice", invoice_number: "BWS-EXAMPLE-1", company_id: "company", company_name: "Example Factory", invoice_date: `${month}-01`, service_month: month, revision: 2, amount: "100.00" }] };
  client.setQueryData(["admin-profit-loss", month], { ...report, management: {
    start_date: `${month}-01`, end_date: indiaToday(), fully_paid_invoices: "1298.00", fully_paid_count: 1,
    received_in_period: "1298.00", other_income: "0.00", gst_paid: "178.00", esic_paid: "25.00", salaries_paid: "900.00",
    invoice_gst: "198.00", invoice_esic: "30.00", manual_expenses: "20.00", bank_charges: "0.00",
    total_income: "1298.00", total_expenses: "1148.00", result: "150.00", undated_paid_invoices: 0, undated_paid_total: "0.00",
    invoices: [{ invoice_id: "invoice", invoice_number: "BWS-PAID-1", company_name: "Example Factory", paid_on: indiaToday(), invoice_total: "1298.00", gst_billed: "198.00", esic_billed: "30.00", service_charge: "100.00" }],
  } });
  const html = renderToStaticMarkup(<QueryClientProvider client={client}><ProfitLoss /></QueryClientProvider>);
  expect(html).toContain('data-testid="profit-loss-service-charges">₹100.00');
  expect(html).toContain('data-testid="profit-loss-result">₹80.00');
  expect(html).toContain('data-testid="profit-loss-revenue">₹1,100.00');
  expect(html).toContain("BWS-EXAMPLE-1"); expect(html).toContain("Example Factory");
  expect(html).toContain("counted once");
  expect(html).toContain('data-testid="settled-invoice-revenue">₹1,298.00');
  expect(html).toContain('data-testid="invoice-gst">₹198.00');
  expect(html).toContain('data-testid="invoice-esic">₹30.00');
  expect(html).toContain('data-testid="gst-paid">₹178.00');
  expect(html).toContain('data-testid="esic-paid">₹25.00');
  expect(html).toContain('data-testid="settled-result">₹150.00');
  expect(html).toContain("BWS-PAID-1");
  client.setQueryData(["ops", "profitability", month], { items: [{ company_id: "company", company_name: "Example Factory", revenue: "1100.00", service_charge_income: "100.00", payroll_cost: "1000.00", operating_expenses: "20.00", salary_cash_expenses: "0.00", profit: "80.00", payroll_registers: 1, invoice_count: 1 }], unassigned_month_revenue: "0.00" });
  const company = renderToStaticMarkup(<QueryClientProvider client={client}><CompanyProfitability /></QueryClientProvider>);
  expect(company).toContain('data-testid="company-service-charge-company">₹100.00');
  expect(company).toContain("₹80.00");
  client.clear();
});

it("compares by ID across January, keeping missing records distinct from zero", () => {
  const client = new QueryClient();
  const row = (company_id: string | null, profit: string) => ({
    company_id, company_name: "Same name", profit, invoice_count: 1, payroll_registers: 1,
  });
  client.setQueryData(["ops", "profitability", "2025-12"], {
    items: [row("old", "40"), {...row("both", "-20"), payroll_registers: 0}, row(null, "10")],
  });
  const html = renderToStaticMarkup(<QueryClientProvider client={client}>
    <ProfitComparison month="2026-01" items={[row("both", "0"), row("new", "90"), row(null, "5")]} />
  </QueryClientProvider>);
  expect(html).toContain("December 2025");
  expect(html).toContain("+₹20.00");
  expect(html).toContain("-₹5.00");
  expect(html.match(/No records/g)).toHaveLength(2);
  expect(html).toContain("Check missing payroll");
});
