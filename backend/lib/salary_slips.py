"""Private, single-employee PDFs from a saved payroll snapshot."""
import calendar
import re
from collections import defaultdict
from datetime import date
from decimal import Decimal
from io import BytesIO
from pathlib import Path
from tempfile import SpooledTemporaryFile
from zipfile import ZipFile

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import simpleSplit
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfgen.canvas import Canvas

from lib.ledger import amount
from lib.quotation_exports import REGULAR, BOLD, rupees

LOGO = str(Path(__file__).resolve().parents[1] / "assets" / "bws.png")
NAVY, INK, MUTED = "#102B50", "#1E3045", "#53677C"
PALE, RULE, WHITE = "#EDF3FA", "#CFD8E3", "#FFFFFF"


def number_words(n):
    if n < 20:
        return ("zero one two three four five six seven eight nine ten eleven twelve "
                "thirteen fourteen fifteen sixteen seventeen eighteen nineteen").split()[n]
    if n < 100:
        tens = "zero ten twenty thirty forty fifty sixty seventy eighty ninety".split()[n // 10]
        return tens + ("-" + number_words(n % 10) if n % 10 else "")
    for unit, word in [(10000000, "crore"), (100000, "lakh"), (1000, "thousand"), (100, "hundred")]:
        if n >= unit:
            count, rest = divmod(n, unit)
            prefix = number_words(count) + " " + word
            return prefix + ((" and " if rest < 100 else " ") + number_words(rest) if rest else "")


def in_words(net):
    whole, paise = divmod(int(net * 100), 100)
    result = number_words(whole).capitalize() + (" rupee" if whole == 1 else " rupees")
    if paise:
        result += " and " + number_words(paise) + (" paisa" if paise == 1 else " paise")
    return result + " only"


def safe_name(value):
    return re.sub(r"[^A-Za-z0-9_-]+", "-", value).strip("-_")[:70] or "employee"


def count(value):
    return format(amount(value).normalize(), "f")


def pay_table(row):
    """Separate older SalaryLessLOP registers, where gross is already reduced
    by penalties and advances and excludes overtime. Never recalculate net."""
    monthly = row.get("calculation_method") == "Monthly"
    basis = row.get("monthly_pay_basis", "SalaryLessLOP")
    legacy = monthly and basis == "SalaryLessLOP"
    gross, net = amount(row["gross_wages"]), amount(row["payable"])
    overtime = amount(row.get("overtime_amount"))
    allowance = amount(row.get("allowance")) if monthly else Decimal(0)
    recovery = amount(row.get("salary_advance")) if monthly else Decimal(0)
    penalty = amount(row.get("penalty")) if monthly else Decimal(0)
    earnings = gross + overtime + recovery + penalty if legacy else gross
    days = row.get("paid_days") if monthly and basis == "PaidDays" else row["worked_days"]
    wages = "Salary after loss of pay" if legacy else f"Wages for {count(days)} days"
    left = [(wages, earnings - allowance - overtime), ("Overtime pay", overtime), ("Allowance", allowance)]
    right = [("Employee ESI", amount(row["esi_deduction"])), ("Employee PF", amount(row["pf_deduction"])),
             ("Advance recovery", recovery), ("Penalty" if penalty else "Other deductions", penalty)]
    deductions = sum(value for _, value in right)
    if earnings - deductions != net:
        raise ValueError("Saved earnings and deductions do not reconcile")
    left.append(("Total earnings" if legacy else "Gross pay", earnings))
    right.append(("Total deductions", deductions))
    return left, right


def payment_index(doc, cutoff):
    grouped = defaultdict(list)
    for item in doc.get("salary_payments", []):
        if not item.get("voided_at") and item["payment_date"] <= cutoff:
            grouped[item["assignment_id"]].append(item)
    return grouped


class Slip:
    def __init__(self):
        self.buffer = BytesIO()
        self.canvas = Canvas(self.buffer, pagesize=A4, pageCompression=1)
        self.canvas.setTitle("Individual salary slip")

    def text(self, x, y, value, size=10, bold=False, color=INK, right=False, width=523, lines=1):
        font = BOLD if bold else REGULAR
        value = " ".join(str(value).split())
        while True:
            parts = simpleSplit(value, font, size, width)
            fits = len(parts) <= lines and all(pdfmetrics.stringWidth(part, font, size) <= width for part in parts)
            if fits or size <= 8:
                break
            size -= 0.5
        self.canvas.setFillColor(HexColor(color))
        self.canvas.setFont(font, size)
        draw = self.canvas.drawRightString if right else self.canvas.drawString
        for i, part in enumerate(parts[:lines]):
            if i == lines - 1 and len(parts) > lines:
                part += "…"
            if pdfmetrics.stringWidth(part, font, size) > width:
                while part and pdfmetrics.stringWidth(part + "…", font, size) > width:
                    part = part[:-1]
                part += "…"
            draw(x, A4[1] - y - i * (size + 2), part)

    def box(self, x, y, w, h, color, radius=0):
        self.canvas.setFillColor(HexColor(color))
        self.canvas.roundRect(x, A4[1] - y - h, w, h, radius, stroke=0, fill=1)

    def field(self, x, y, label, value, width=111):
        self.text(x, y, label, 8.3, True, MUTED, width=width)
        self.text(x, y+19, value, 10.7, True, NAVY, width=width)

    def render(self, doc, row, entries):
        text, box = self.text, self.box
        month = date.fromisoformat(doc["month"] + "-01")
        days = calendar.monthrange(month.year, month.month)[1]
        firm = doc.get("supplier", {}).get("name") or "Brothers Workforce Solutions"
        self.canvas.setAuthor(firm)
        self.canvas.drawImage(LOGO, 36, A4[1]-72, 42, 42, mask="auto")
        text(88, 47, firm, 15, True, NAVY, width=342)
        text(88, 64, "EMPLOYEE SALARY SLIP", 8.8, True, MUTED)
        text(559, 46, "PRIVATE", 10, True, NAVY, True)
        text(559, 63, "Payroll revision " + str(doc["revision"]), 9, False, MUTED, True)
        box(36, 87, 523, 1.25, NAVY)
        box(36, 86, 72, 3, "#ED6C21")
        name = " ".join(row["full_name"].split())
        if pdfmetrics.stringWidth(name, BOLD, 17) > 351:
            text(36, 114, name, 16, True, NAVY, width=351, lines=2)
        else:
            text(36, 132, name, 25, True, NAVY, width=351)
        text(559, 117, "PAY PERIOD", 8.5, True, MUTED, True)
        text(559, 139, month.strftime("%B %Y"), 15, True, NAVY, True)
        text(36, 160, row.get("role") or "Employee", 11, False, MUTED, width=290)
        text(559, 160, "ID  " + (row.get("employee_id") or row["assignment_id"]), 10, True, NAVY, True, 220)
        text(36, 184, "Assigned worksite", 10, False, MUTED)
        text(139, 184, doc["company_name"], 10, True, NAVY, width=420, lines=2)
        monthly = row.get("calculation_method") == "Monthly"
        rate = row.get("per_day_salary") if monthly else row.get("daily_rate")
        ot_rate = row.get("effective_overtime_rate") or row.get("overtime_rate")
        fields = [("MONTHLY SALARY", rupees(amount(row.get("base_salary")))) if monthly else ("PAY BASIS", "Daily wages"),
                  ("WORKED DAYS", f'{count(row["worked_days"])} of {days} days'),
                  ("DAILY RATE", rupees(amount(rate))),
                  ("OVERTIME", f'{count(row.get("overtime_hours"))} h × {rupees(amount(ot_rate))}')]
        box(36, 207, 523, 62, PALE, 6)
        for i, (label, val) in enumerate(fields):
            x = 36 + i*131
            self.field(x+12, 230, label, val)
            if i:
                box(x, 220, .65, 36, RULE)
        text(36, 306, "Earnings and deductions", 15, True, NAVY)
        text(559, 306, "Amounts in INR", 9, False, MUTED, True)
        box(36, 321, 523, 33, NAVY)
        for i, rows in enumerate(pay_table(row)):
            x = 48 + i*262
            text(x, 342, ("Earnings", "Deductions")[i], 10, True, WHITE)
            text(x+236, 342, "Amount", 10, True, WHITE, True)
            for j, (label, value) in enumerate(rows):
                total = j == len(rows)-1
                y = 354 + (4 if total else j)*31
                if total:
                    box(x-12, y, 261.5, 31, PALE)
                text(x, y+20, label, 10.1, total, NAVY, width=124)
                text(x+236, y+20, rupees(value)[1:], 10.1, total, NAVY, True, 108)
        for i in range(1, 6):
            box(36, 354+i*31, 523, .65, RULE)
        box(297.5, 354, .65, 155, RULE)
        net = amount(row["payable"])
        box(36, 534, 523, 87, NAVY, 7)
        box(36, 547, 4, 61, "#ED6C21")
        text(52, 568, "Net pay", 17, True, WHITE)
        text(543, 570, rupees(net), 23, True, WHITE, True, 330)
        text(52, 596, in_words(net), 10.5, False, WHITE, width=488, lines=2)
        self.payment_details(doc, row, entries, net)
        self.canvas.showPage()
        self.canvas.save()
        return self.buffer.getvalue()

    def payment_details(self, doc, row, entries, net):
        paid = sum((amount(p["amount"]) for p in entries), Decimal(0))
        advances = sum((amount(p["amount"]) for p in entries if p["kind"] == "Advance"), Decimal(0))
        if paid > net:
            raise ValueError("Payment exceeds saved net pay")
        status = "Paid in full" if paid == net else "Partially paid" if paid else "Unpaid"
        if not net:
            status = "No pay due"
        latest = max(entries, key=lambda item: item["payment_date"], default=None)
        when = date.fromisoformat(latest["payment_date"]).strftime("%d %b %Y") if latest else "—"
        method = latest["method"] if latest else "—"
        self.text(36, 654, "Payment details", 14, True, NAVY)
        self.text(559, 654, "Payer · " + doc.get("cost_responsibility", "Agency"), 9, False, MUTED, True)
        self.box(36, 665, 523, .65, RULE)
        self.field(36, 685, "Payment status", status)
        self.field(163, 685, "LAST PAYMENT", when)
        self.field(297, 685, "LAST METHOD", "Bank transfer" if method == "Bank" else method)
        self.field(434, 685, "BALANCE", rupees(net - paid), 125)
        self.box(36, 718, 523, .65, RULE)
        self.text(36, 737, f"Paid to date {rupees(paid)}   /   Includes advances of {rupees(advances)}", 9.4, False, MUTED)
        esi = rupees(amount(row.get("esi_employer_contribution")))
        pf = rupees(amount(row.get("pf_employer_contribution")))
        self.text(36, 756, f"Employer contributions excluded from deductions   •   ESI {esi}   /   PF {pf}", 9.4, False, MUTED)
        note = "Professional tax not applied in this register."
        if row.get("calculation_method") == "Monthly" and row.get("monthly_pay_basis", "SalaryLessLOP") == "SalaryLessLOP":
            note += "   /   Payroll gross before overtime " + rupees(amount(row["gross_wages"]))
        self.text(36, 773, note, 8.8, False, MUTED)
        self.box(36, 787, 523, .65, RULE)
        self.text(36, 805, "Computer-generated salary slip for the named employee only.", 8.7, False, MUTED)
        self.text(559, 805, "PRIVATE", 8.7, True, NAVY, True)


def build_archive(doc, cutoff):
    # Bound memory even for a full register. Anonymous spill files close after streaming.
    archive = SpooledTemporaryFile(max_size=4*1024*1024, mode="w+b")
    try:
        payments = payment_index(doc, cutoff)
        with ZipFile(archive, "w") as output:
            for index, row in enumerate(doc["lines"], start=1):
                employee = safe_name(row.get("employee_id") or row["assignment_id"])
                name = f'{index:04d}-BWS-{employee}-{safe_name(row["full_name"])}-{doc["month"]}.pdf'
                output.writestr(name, Slip().render(doc, row, payments[row["assignment_id"]]))
        archive.seek(0)
        return archive
    except BaseException:
        archive.close()
        raise
