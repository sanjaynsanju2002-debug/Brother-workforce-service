"""Download-only payroll operations using isolated in-memory records."""
from decimal import Decimal
from io import BytesIO
from zipfile import ZipFile

import pytest
from pypdf import PdfReader

from lib.permissions import permits
from lib.salary_slips import in_words, pay_table, payment_index, safe_name
from tests.test_operations import company, login, payrun, person, session, store

ROOT = "/api/admin/operations/payroll"


def pdf_text(data):
    pdf = PdfReader(BytesIO(data))
    assert len(pdf.pages) == 1
    return pdf.pages[0].extract_text()


@pytest.mark.asyncio
async def test_download_one_or_everyone_in_selected_payroll(store):
    async with session() as admin, session() as stranger:
        await login(admin)
        a = await company(admin, "Unit One")
        b = await company(admin, "Unit Two")
        first = await person(admin, a["id"], "Alice")
        second = await person(admin, a["id"], "Bob")
        other = await person(admin, b["id"], "Outside Employee")
        run, _ = await payrun(admin, a["id"], [first, second])
        await payrun(admin, b["id"], [other])
        period = {"company_id": a["id"], "month": run["month"]}
        months = await admin.get(ROOT + "/slip-months", params={"company_id": a["id"]})
        assert months.json() == [run["month"]]
        roster = await admin.get(ROOT + "/slips", params=period)
        assert roster.headers["cache-control"] == "private, no-store"
        assert {r["full_name"] for r in roster.json()["items"]} == {"Alice", "Bob"}
        assert (await admin.get(ROOT + "/slips", params=dict(period, month="2001-04"))).status_code == 404
        root = ROOT + "/" + run["id"]
        archive = root + "/payslips.zip"
        single = root + "/payslip/" + first["id"] + ".pdf"
        assert (await stranger.get(archive + "?revision=1")).status_code == 401
        assert (await admin.get(archive + "?revision=99")).status_code == 409
        assert (await admin.get(single + "?revision=99")).status_code == 409
        assert (await admin.get(root + "/payslip/" + other["id"] + ".pdf")).status_code == 404
        individual = await admin.get(single + "?revision=1")
        assert individual.status_code == 200
        text = pdf_text(individual.content)
        assert "Alice" in text and "Bob" not in text and "Unpaid" in text
        assert "Earnings and deductions" in text and "₹1,000.00" in text
        response = await admin.get(archive + "?revision=1")
        assert response.status_code == 200 and response.headers["content-type"] == "application/zip"
        assert response.headers["cache-control"] == "private, no-store"
        with ZipFile(BytesIO(response.content)) as z:
            assert len(set(z.namelist())) == 2 and z.testzip() is None
            for name in z.namelist():
                assert name.endswith(run["month"] + ".pdf") and "/" not in name
                page = pdf_text(z.read(name))
                assert "Outside Employee" not in page
                assert ("Alice" in page) != ("Bob" in page)
                if "Alice" in page:
                    assert page == text
        assert (await admin.get(ROOT + "/slips", params=period)).json() == roster.json()


def test_slips_require_finance_access():
    for suffix in ["/slip-months", "/slips", "/id/payslips.zip", "/id/payslip/person.pdf"]:
        for role in ("finance", "owner", "client", "operator", "recruiter", "viewer", "attendance"):
            assert permits(role, ROOT + suffix, "GET") == (role in ("owner", "finance"))


def test_reports_saved_amounts_without_subtracting_advances_twice():
    row = dict(calculation_method="Monthly", worked_days="24.5", paid_days="26", overtime_amount="100",
               gross_wages="14500", esi_deduction="100", pf_deduction="200", salary_advance="400",
               allowance="200", penalty="100", payable="14300")
    for basis in ["SalaryLessLOP", "PaidDays", "WorkedDays"]:
        gross = "14500" if basis == "SalaryLessLOP" else "15100"
        left, right = pay_table(dict(row, monthly_pay_basis=basis, gross_wages=gross))
        assert left[0][1] == 14800 and left[-1][1] == 15100 and right[-1][1] == 800
        assert left[-1][1] - right[-1][1] == Decimal(row["payable"])
    with pytest.raises(ValueError):
        pay_table(dict(row, payable="1"))
    assert in_words(Decimal("15780.25")) == "Fifteen thousand seven hundred and eighty rupees and twenty-five paise only"
    assert in_words(Decimal("100001")) == "One lakh and one rupees only"
    assert safe_name("../../a\\b") == "a-b"
    entry = {"assignment_id": "one", "payment_date": "2026-12-01"}
    doc = {"salary_payments": [entry, dict(entry, voided_at="2026-12-01"), dict(entry, payment_date="2027-01-01")]}
    assert payment_index(doc, "2026-12-31")["one"] == [entry]
