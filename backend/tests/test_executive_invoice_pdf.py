"""Executive layout preserves billing data and handles flowing invoice content."""
from decimal import Decimal
from io import BytesIO
import pytest
from pypdf import PdfReader
from lib.invoice_exports import export_pdf
from tests.test_invoice_custom_items import custom_payload
from tests.test_invoices import payload, saved_invoice


def assert_signature_bottom_left(reader, supplier_name):
    positions = []
    for page_number, page in enumerate(reader.pages):
        def locate(text, cm, tm, font, size):
            if text.strip() in (f"For {supplier_name}", "Authorised signatory"):
                x = tm[4] * cm[0] + tm[5] * cm[2] + cm[4]
                y = tm[4] * cm[1] + tm[5] * cm[3] + cm[5]
                positions.append((page_number, text.strip(), x, y))
        page.extract_text(visitor_text=locate)
    assert len(positions) == 2
    for page_number, text, x, y in positions:
        assert page_number == len(reader.pages) - 1
        assert 36 <= x <= 44
        assert 35 < y < 125  # Above footer, in the final page's bottom-left area.
    assert positions[0][3] > positions[1][3] + 20


@pytest.mark.parametrize('mode', ['managed_services', 'services_only'])
def test_executive_pdf_keeps_business_details_items_totals_and_snapshot(mode):
    data = custom_payload(mode)
    data.update(client_gstin='CLIENT-GST-EXAMPLE', notes='Agreed terms: retain <reference> & original details.',
                supplier={'payment_details':'Account name: Example business\nBank reference: SAMPLE-ONLY'})
    invoice = saved_invoice(data)
    before = invoice.model_dump(mode='json')
    reader = PdfReader(BytesIO(export_pdf(invoice)))
    assert len(reader.pages) == 1
    text = reader.pages[0].extract_text()
    for expected in ['INVOICE', 'BILL TO', 'BILLING PERIOD', 'October 2026', invoice.invoice_number,
                     '16/10/2026', '15/11/2026', 'CLIENT-GST-EXAMPLE', 'PAYMENT DETAILS', 'SAMPLE-ONLY',
                     '<reference> & original details.', 'Packing and dispatch support', f'{invoice.totals.total:,.2f}']:
        assert expected in text
    assert 'DRAFT FOR DESIGN REVIEW' not in text
    assert len(reader.pages[0].images) == 1
    assert invoice.model_dump(mode='json') == before
    assert_signature_bottom_left(reader, invoice.supplier.name)


def test_executive_pdf_flows_very_tall_items_and_long_payment_instructions():
    data = custom_payload()
    data['lines'][0]['description'] = '\n'.join(f'Work line {i}' for i in range(75))
    data['supplier'] = {'payment_details': '\n'.join(f'Instruction {i}' for i in range(45))}
    data['notes'] = '\n'.join(f'Note {i}' for i in range(80))
    invoice = saved_invoice(data)
    reader = PdfReader(BytesIO(export_pdf(invoice)))
    text = ' '.join(page.extract_text() for page in reader.pages)
    assert len(reader.pages) > 1
    assert_signature_bottom_left(reader, invoice.supplier.name)
    for expected in ['Work line 74', 'Instruction 44', 'Note 79', f'{invoice.totals.total:,.2f}', 'Authorised signatory']:
        assert expected in text


def test_executive_pdf_keeps_large_entered_amounts_readable_and_exact():
    data = custom_payload()
    data['lines'][0]['amount'] = '1000000000000000.00'
    invoice = saved_invoice(data)
    text = ' '.join(page.extract_text() for page in PdfReader(BytesIO(export_pdf(invoice))).pages)
    assert f'{Decimal(data["lines"][0]["amount"]):,.2f}' in text
    assert f'{invoice.totals.total:,.2f}' in text


def test_standard_wage_invoice_retains_one_page_with_bottom_left_signature():
    data = payload()
    data.update(esi_percentage="3.25", pf_percentage="12", cgst_percentage="9", sgst_percentage="9",
                supplier={"payment_details": "Account name: Brothers Workforce Solutions\nBank / account / IFSC: To be provided"})
    invoice = saved_invoice(data)
    reader = PdfReader(BytesIO(export_pdf(invoice)))
    assert len(reader.pages) == 1
    assert_signature_bottom_left(reader, invoice.supplier.name)
