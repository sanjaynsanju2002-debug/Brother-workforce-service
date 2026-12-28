from routers.compliance import prepare


def test_worksheet():
    invoice = dict(
        invoice_number="1",
        invoice_date="2026-01-01",
        totals=dict(
            subtotal="1000", gst_amount="180", cgst_amount="90", sgst_amount="90"
        ),
    )
    line = dict(
        assignment_id="1",
        full_name="QA",
        gross_wages="10000",
        esi_deduction="75",
        esi_employer_contribution="325",
    )
    register = dict(company_id="A", company_name="QA", lines=[line])
    data = prepare(
        [invoice],
        [register, {**register, "cost_responsibility": "Client"}],
        [
            dict(kind="Credit note", taxable="100", amount="18"),
            dict(kind="Input credit", amount="11"),
            dict(kind="Input credit", amount="50", cancelled=True),
            dict(kind="ESI", completed="2026-02-01", amount="310"),
        ],
        {("B", "1"): "Verified"},
    )
    assert data["totals"]["GST less ITC"] == "151.00"
    assert data["workers"][0]["review"] == "Check registration"
    assert data["totals"]["ESI contribution less recorded payment"] == "90.00"
    assert data["invoices"][0]["unclassified"] == "0.00"


def test_installment_and_settlement():
    from routers.pay_workbook import balances, estimate

    reg = dict(
        company_id="A",
        month="2025-01",
        lines=[
            dict(
                assignment_id="x",
                calculation_method="Monthly",
                salary_advance="300",
                payable="700",
            )
        ],
        salary_payments=[
            dict(
                assignment_id="x",
                amount="100",
                kind="Advance",
                payment_date="2025-01-01",
            )
        ],
    )
    wages, recovered = balances([reg, {**reg, "cost_responsibility": "Client"}])
    key = ("A", "x")
    terms = dict(
        start="2025-01",
        principal="500",
        installment="300",
        benefits="50",
        deductions="10",
    )
    result = estimate(terms, wages[key], recovered[key], "2025-02")
    assert result["suggested"] == "200.00"
    assert result["settlement"] == "440.00"
    assert (
        estimate({**terms, "installment": "0"}, 0, [], "2025-01")["suggested"]
        == "500.00"
    )
