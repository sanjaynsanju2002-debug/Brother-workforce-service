import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it } from "vitest";
import ProfitLoss from "./ProfitLoss";
import CompanyProfitability from "../operations/CompanyProfitability";
import { indiaToday } from "@/lib/finance";

it("shows service-charge income separately from total revenue and net profit, with saved invoice details", () => {
  const month = indiaToday().slice(0, 7);
  const client = new QueryClient();
  const report = { month, revenue: "1100.00", service_charge_income: "100.00", expenses: "1020.00", payroll_cost: "1000.00", operating_expenses: "20.00", salary_cash_expenses: "0.00", profit_loss: "80.00", invoice_count: 1, expense_count: 1, missing_payroll_companies: 0, unassigned_invoice_count: 0, unassigned_invoice_revenue: "0.00", unpaid_invoice_amount: "1298.00", unpaid_invoice_count: 1, service_charge_entries: [{ invoice_id: "invoice", invoice_number: "BWS-EXAMPLE-1", company_id: "company", company_name: "Example Factory", invoice_date: `${month}-01`, service_month: month, revision: 2, amount: "100.00" }] };
  client.setQueryData(["admin-profit-loss", month], report);
  const html = renderToStaticMarkup(<QueryClientProvider client={client}><ProfitLoss /></QueryClientProvider>);
  expect(html).toContain('data-testid="profit-loss-service-charges">₹100.00');
  expect(html).toContain('data-testid="profit-loss-result">₹80.00');
  expect(html).toContain('data-testid="profit-loss-revenue">₹1,100.00');
  expect(html).toContain("BWS-EXAMPLE-1"); expect(html).toContain("Example Factory");
  expect(html).toContain("counted once");
  client.setQueryData(["ops", "profitability", month], { items: [{ company_id: "company", company_name: "Example Factory", revenue: "1100.00", service_charge_income: "100.00", payroll_cost: "1000.00", operating_expenses: "20.00", salary_cash_expenses: "0.00", profit: "80.00", payroll_registers: 1, invoice_count: 1 }], unassigned_month_revenue: "0.00" });
  const company = renderToStaticMarkup(<QueryClientProvider client={client}><CompanyProfitability /></QueryClientProvider>);
  expect(company).toContain('data-testid="company-service-charge-company">₹100.00');
  expect(company).toContain("₹80.00");
  client.clear();
});
