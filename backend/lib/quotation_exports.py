"""Render a saved quotation in the branded, client-facing quotation layout."""

from io import BytesIO
from xml.sax.saxutils import escape
from zipfile import ZipFile

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from lib.invoice_exports import TEMPLATE
from lib.invoices import BILLING_LABELS, InvoiceTotals, round_money
from models.workflows import QUOTATION_LABELS, Quote


NAVY = colors.HexColor("#10284C")
INK = colors.HexColor("#18283E")
MUTED = colors.HexColor("#4E6076")
LINE = colors.HexColor("#D9E2EC")
PALE = colors.HexColor("#F4F7FB")
BLUE = colors.HexColor("#E6EDF7")
ORANGE = colors.HexColor("#A53513")
PEACH = colors.HexColor("#FFF0E8")
WHITE_TEXT = colors.HexColor("#DBE6F6")

REGULAR, BOLD = "QuotationInter", "QuotationInterBold"
FONT_DIR = TEMPLATE.parent / "quotation-fonts"
pdfmetrics.registerFont(TTFont(REGULAR, str(FONT_DIR / "Inter-Regular.ttf")))
pdfmetrics.registerFont(TTFont(BOLD, str(FONT_DIR / "Inter-Bold.ttf")))


def rupees(value):
    whole, fraction = f"{round_money(value):.2f}".split(".")
    if len(whole) > 3:
        leading, last = whole[:-3], whole[-3:]
        pairs = [leading[max(0, end - 2):end] for end in range(len(leading), 0, -2)]
        whole = ",".join([*reversed(pairs), last])
    return f"₹{whole}.{fraction}"


def display_date(date):
    return f"{date.day} {date:%b %Y}"


def _table(rows, widths, commands=(), **options):
    table = Table(rows, colWidths=widths, hAlign="LEFT", **options)
    table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        *commands,
    ]))
    return table


def export_quotation_pdf(quote: Quote, totals: InvoiceTotals) -> bytes:
    output = BytesIO()
    doc = SimpleDocTemplate(
        output, pagesize=A4, leftMargin=37, rightMargin=37, topMargin=27, bottomMargin=38,
        title=f"{quote.title} | {quote.number}", author="Brothers Workforce Solutions",
    )
    width = doc.width - 12  # The standard frame reserves six points on each side.
    normal = ParagraphStyle("QuoteBody", fontName=REGULAR, fontSize=9.5, leading=13, textColor=INK)
    bold = ParagraphStyle("QuoteBold", parent=normal, fontName=BOLD)
    small = ParagraphStyle("QuoteSmall", parent=normal, fontSize=8.7, leading=12, textColor=MUTED)
    label = ParagraphStyle("QuoteLabel", parent=small, fontName=BOLD)
    heading = ParagraphStyle("QuoteHeading", parent=bold, fontSize=13, leading=17, textColor=NAVY, keepWithNext=True)
    title = ParagraphStyle("QuoteTitle", parent=bold, fontSize=26, leading=31, textColor=NAVY)
    subtitle = ParagraphStyle("QuoteSubtitle", parent=normal, fontSize=11, leading=15, textColor=MUTED)
    right = ParagraphStyle("QuoteRight", parent=normal, alignment=TA_RIGHT)
    right_meta = ParagraphStyle("QuoteRightMeta", parent=small, alignment=TA_RIGHT)
    right_bold = ParagraphStyle("QuoteRightBold", parent=bold, alignment=TA_RIGHT)
    orange_label = ParagraphStyle("QuoteOrange", parent=right_meta, fontName=BOLD, textColor=ORANGE)

    def p(text, style=normal, *, multiline=False):
        if multiline:
            markup = "<br/>".join(escape(line.strip()) for line in text.splitlines() if line.strip())
        else:
            markup = escape(" ".join(str(text).split()))
        return Paragraph(markup, style)

    def amount(value, space, *, size=9.5, strong=False, color=INK, align=TA_RIGHT):
        value = rupees(value)
        font = BOLD if strong else REGULAR
        size = min(size, space / max(pdfmetrics.stringWidth(value, font, 1), 1))
        style = ParagraphStyle("QuoteAmount", parent=normal, fontName=font, fontSize=size,
                               leading=max(13, size + 3), textColor=color, alignment=align)
        return p(value, style)

    def section(name, value, style=normal):
        return [p(name, label), Spacer(1, 2), p(value, style)]

    def rule():
        return _table([[""]], [width], [("LINEABOVE", (0, 0), (-1, 0), .55, LINE)])

    def pricing_table(rows, widths, highlights=()):
        return _table(rows, widths, [
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("LEFTPADDING", (0, 0), (-1, -1), 10),
            ("RIGHTPADDING", (0, 0), (-1, -1), 10),
            ("TOPPADDING", (0, 0), (-1, -1), 5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ("BACKGROUND", (0, 0), (-1, 0), BLUE),
            ("LINEBELOW", (0, 1), (-1, -1), .45, LINE),
            *highlights,
        ], repeatRows=1, minRowHeights=[24] * len(rows))

    monthly = quote.service_type == "managed_staffing"
    placement = quote.service_type == "one_time_recruitment"
    reference_only = not quote.service_type and quote.billing_mode == "services_only"
    service_name = QUOTATION_LABELS[quote.service_type] if quote.service_type else BILLING_LABELS[quote.billing_mode]
    units = sum(line.quantity for line in quote.lines)
    unit_label = "placement" if placement else "operator" if monthly and all(
        "operator" in line.description.casefold() for line in quote.lines
    ) else "worker"
    uniform = (monthly or placement) and len(quote.lines) == 1
    tax_included = bool(quote.cgst_percentage or quote.sgst_percentage)
    total_label = "Estimated monthly total" if monthly else "Estimated total"

    with ZipFile(TEMPLATE) as template:
        logo = Image(BytesIO(template.read("xl/media/image.png")), width=110, height=75)
    story = [
        _table([[logo, [
            p("Quotation", orange_label), Spacer(1, 4), p(quote.number, right_bold), Spacer(1, 5),
            p(f"Issued {display_date(quote.quote_date)}", right_meta),
            p(f"Valid until {display_date(quote.valid_until)}", right_meta),
        ]]], [width * .45, width * .55]),
        Spacer(1, 10), rule(), Spacer(1, 11),
        p(quote.title, title), p(service_name, subtitle), Spacer(1, 13),
    ]
    client = section("Prepared for", quote.company_name, bold)
    if quote.contact_name:
        client += [p(quote.contact_name, small)]
    if quote.enquiry_reference:
        client += [p(f"Enquiry {quote.enquiry_reference}", small)]
    if quote.worksite:
        story.append(_table([[client, section("Worksite", quote.worksite, bold)]], [width * .56, width * .44]))
    else:
        story.extend(client)
    story.append(Spacer(1, 13))

    hero_caption = ParagraphStyle("QuoteHeroCaption", parent=small, textColor=WHITE_TEXT)
    hero_right = ParagraphStyle("QuoteHeroRight", parent=hero_caption, alignment=TA_RIGHT)
    suffix = ", including GST" if tax_included else ""
    if monthly:
        unit_count = f"{units:g} {unit_label}{'s' if units != 1 else ''} for 1 month"
    elif placement:
        unit_count = f"{units:g} expected placement{'s' if units != 1 else ''}"
    else:
        unit_count = ""
    hero_left = [p(total_label, hero_caption), Spacer(1, 3),
                 amount(totals.total, width * .60 - 34, size=26, strong=True, color=colors.white, align=TA_LEFT)]
    if unit_count:
        hero_left += [Spacer(1, 3), p(unit_count + suffix, hero_caption)]
    elif tax_included:
        hero_left += [Spacer(1, 3), p("Including GST", hero_caption)]

    hero_columns = [hero_left]
    hero_widths = [width]
    if uniform:
        hero_columns.append([
            p(f"Per {unit_label}{suffix}", hero_right), Spacer(1, 4),
            amount(totals.total / units, width * .40 - 34, size=17, strong=True, color=colors.white),
        ])
        hero_widths = [width * .60, width * .40]
    story += [_table([hero_columns], hero_widths, [
        ("BACKGROUND", (0, 0), (-1, -1), NAVY),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 16),
        ("RIGHTPADDING", (0, 0), (-1, -1), 16),
        ("TOPPADDING", (0, 0), (-1, -1), 11),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 11),
    ], cornerRadii=[9] * 4), Spacer(1, 13)]

    if not uniform:
        rows = [[p("Role or service", bold), p("Quantity", right_bold), p("Rate", right_bold), p("Amount", right_bold)]]
        for index, line in enumerate(quote.lines):
            rows.append([
                [p(line.description), p(line.unit, small)],
                p(f"{line.quantity:g}", right),
                amount(line.rate, width * .20 - 20),
                amount(totals.line_amounts[f"item_quote_{index}"], width * .23 - 20),
            ])
        story += [
            p("Wage reference by role" if reference_only else "Rates by role", heading), Spacer(1, 4),
            pricing_table(rows, [width * value for value in (.43, .14, .20, .23)]), Spacer(1, 13),
        ]
    else:
        story += [p(quote.lines[0].description, small), Spacer(1, 5)]

    entries = []
    if placement:
        entries.append(("Placement fees", totals.service_charge, "fee"))
    elif reference_only:
        entries.append(("Wage reference (excluded from total)", totals.base_amount, "normal"))
    else:
        entries += [
            ("Gross salary" if monthly else "Staffing charges", totals.base_amount, "normal"),
            (f"Employer ESI ({quote.esi_percentage:g}%)", totals.esi_amount, "normal"),
            (f"Employer PF ({quote.pf_percentage:g}%)", totals.pf_amount, "normal"),
        ]
    if not placement:
        fee_label = "Staffing service fee"
        if quote.service_fee_per_worker is not None and not uniform:
            fee_label += f" ({rupees(quote.service_fee_per_worker)} per worker)"
        elif quote.service_fee_per_worker is None:
            fee_label += f" ({quote.service_percentage:g}%)"
        entries.append((fee_label, totals.service_charge, "fee"))
    entries += [
        ("Subtotal before GST", totals.subtotal, "subtotal"),
        (f"CGST ({quote.cgst_percentage:g}%)", totals.cgst_amount, "normal"),
        (f"SGST ({quote.sgst_percentage:g}%)", totals.sgst_amount, "normal"),
        ("Total including GST" if tax_included else "Total", totals.total, "total"),
    ]
    columns = [width * .53, width * .22, width * .25] if uniform else [width * .70, width * .30]
    rows = [[p("Charge", bold), *([p(f"Per {unit_label}", right_bold)] if uniform else []),
             p(f"All {units:g} {unit_label}{'s' if units != 1 else ''}" if uniform else "Amount", right_bold)]]
    highlights = []
    fills = {"fee": PEACH, "subtotal": PALE, "total": BLUE}
    fee_style = ParagraphStyle("QuoteFee", parent=bold, textColor=ORANGE)
    for name, value, kind in entries:
        strong = kind != "normal"
        if strong:
            highlights.append(("BACKGROUND", (0, len(rows)), (-1, len(rows)), fills[kind]))
        color = ORANGE if kind == "fee" else NAVY if strong else INK
        row = [p(name, fee_style if kind == "fee" else bold if strong else normal)]
        if uniform:
            row.append(amount(value / units, columns[1] - 20, strong=strong, color=color))
        rows.append([*row, amount(value, columns[-1] - 20, strong=strong, color=color)])
    story += [
        p("Monthly pricing" if monthly else "Pricing summary", heading), Spacer(1, 4),
        pricing_table(rows, columns, highlights),
    ]
    if uniform and any(round_money(value / units) * units != value for _, value, _ in entries):
        story += [Spacer(1, 4), p(f"Per {unit_label} amounts are rounded to the nearest paise.", small)]
    story.append(Spacer(1, 13))

    payment = [p("Payment terms", heading), Spacer(1, 3),
               p(f"{quote.payment_days} days from the invoice date", bold), Spacer(1, 4)]
    payment.append(p(
        "Fees apply to successful placements under the agreed terms." if placement else
        "Invoices reflect actual staffing quantities and the agreed billing terms.", small,
    ))
    dates = []
    if quote.contract_start:
        dates.append(p(f"Service starts {display_date(quote.contract_start)}", small))
    if quote.contract_end:
        dates.append(p(f"Service ends {display_date(quote.contract_end)}", small))
    scope = [p("Scope and shifts", heading), Spacer(1, 3), *dates]
    if quote.scope:
        scope.append(p(quote.scope, normal, multiline=True))
    if quote.scope or dates:
        scope_width, payment_width = width * .48, width * .44
        if sum(item.wrap(scope_width, doc.height)[1] for item in scope) <= 105:
            story.append(_table([[scope, "", payment]], [scope_width, width * .08, payment_width]))
        else:
            story.extend([*scope, Spacer(1, 10), *payment])
    else:
        story.extend(payment)

    if quote.terms:
        story += [Spacer(1, 11), rule(), Spacer(1, 7), p("Commercial terms", heading),
                  p(quote.terms, small, multiline=True)]
    if not quote.service_type:
        story += [Spacer(1, 7), p(f"Recorded status: {quote.status} (internal record; not proof of client acceptance)", small)]

    def continuation(canvas, document):
        canvas.saveState()
        canvas.setFont(REGULAR, 7)
        canvas.setFillColor(MUTED)
        canvas.drawString(43, 20, quote.number)
        canvas.drawRightString(A4[0] - 43, 20, f"Page {document.page}")
        canvas.restoreState()

    doc.build(story, onLaterPages=continuation)
    return output.getvalue()
