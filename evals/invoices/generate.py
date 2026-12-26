"""Builds the labelled invoice samples (simple text PDFs) and labels.json.

Synthetic data only: made-up vendors, numbers and addresses. Run with
`python3 -I evals/invoices/generate.py` after editing SAMPLES; commit the output.
"""
import json, pathlib

OUT = pathlib.Path(__file__).parent

SAMPLES = [
    {"file": "01-us-standard.pdf", "lines": [
        "Northwind Office Supply Co.", "1200 Harbor Way, Seattle WA 98101", "", "INVOICE",
        "Invoice #: NW-10482", "Invoice date: March 3, 2026", "Due date: April 2, 2026", "PO Number: PO-7731", "",
        "Description                 Qty   Unit     Amount",
        "A4 copy paper (box)          10   24.00    240.00",
        "Toner cartridge black         4   62.50    250.00",
        "Delivery                      1   15.00     15.00", "",
        "Subtotal: $505.00", "Sales tax (10%): $50.50", "TOTAL DUE: $555.50 USD"],
     "label": {"vendorName": "Northwind Office Supply Co.", "invoiceNumber": "NW-10482", "poNumber": "PO-7731",
               "invoiceDate": "2026-03-03", "dueDate": "2026-04-02", "currency": "USD",
               "subtotal": "505.00", "taxTotal": "50.50", "total": "555.50", "lineCount": 3, "isInvoice": True}},
    {"file": "02-eu-vat.pdf", "lines": [
        "Brightline Logistik GmbH", "Hafenstrasse 12, 20457 Hamburg", "USt-IdNr. DE123456789", "",
        "Rechnung / Invoice No. 2026-0317", "Date: 17.03.2026", "Payment terms: 30 days (due 16.04.2026)", "",
        "Freight Hamburg - Rotterdam     1  1.250,00 EUR",
        "Fuel surcharge                  1    187,50 EUR", "",
        "Net amount: 1.437,50 EUR", "VAT 19%: 273,13 EUR", "Total: 1.710,63 EUR"],
     "label": {"vendorName": "Brightline Logistik GmbH", "invoiceNumber": "2026-0317", "poNumber": None,
               "invoiceDate": "2026-03-17", "dueDate": "2026-04-16", "currency": "EUR",
               "subtotal": "1437.50", "taxTotal": "273.13", "total": "1710.63", "lineCount": 2, "isInvoice": True}},
    {"file": "03-uk-no-tax.pdf", "lines": [
        "Fern & Hollow Design Ltd", "Studio 4, 22 Mill Lane, Bristol BS1 5AB", "", "Tax invoice INV/0091",
        "Issued 1 February 2026 - payable on receipt", "Your ref: PO 5521", "",
        "Brand identity workshop (2 days)   2,400.00",
        "Logo files and guidelines            800.00", "",
        "Total GBP 3,200.00", "Not VAT registered"],
     "label": {"vendorName": "Fern & Hollow Design Ltd", "invoiceNumber": "INV/0091", "poNumber": "PO 5521",
               "invoiceDate": "2026-02-01", "dueDate": None, "currency": "GBP",
               "subtotal": "3200.00", "taxTotal": None, "total": "3200.00", "lineCount": 2, "isInvoice": True}},
    {"file": "04-india-gst.pdf", "lines": [
        "Saffron Cloud Services Pvt Ltd", "GSTIN 29ABCDE1234F1Z5, Bengaluru", "", "TAX INVOICE",
        "Invoice No: SCS/25-26/0412   Date: 28-02-2026", "Due: 15-03-2026", "",
        "Managed hosting - February   1   45,000.00",
        "Support retainer             1   12,000.00", "",
        "Taxable value: 57,000.00", "CGST 9%: 5,130.00", "SGST 9%: 5,130.00", "Grand total: INR 67,260.00"],
     "label": {"vendorName": "Saffron Cloud Services Pvt Ltd", "invoiceNumber": "SCS/25-26/0412", "poNumber": None,
               "invoiceDate": "2026-02-28", "dueDate": "2026-03-15", "currency": "INR",
               "subtotal": "57000.00", "taxTotal": "10260.00", "total": "67260.00", "lineCount": 2, "isInvoice": True}},
    {"file": "05-many-lines.pdf", "lines": [
        "Cedar Street Catering", "88 Cedar St, Austin TX", "", "Invoice 3307   Date 2026-01-20   Terms Net 15", "PO#: 4410-B", "",
        "Breakfast boxes          40 x 12.50   500.00",
        "Coffee service           40 x  3.00   120.00",
        "Lunch platters            8 x 85.00   680.00",
        "Vegetarian platters       4 x 80.00   320.00",
        "Dessert tray              2 x 45.00    90.00",
        "Staffing (hours)          6 x 30.00   180.00", "",
        "Subtotal 1,890.00", "Tax 8.25% 155.93", "Amount due USD 2,045.93", "Due by 2026-02-04"],
     "label": {"vendorName": "Cedar Street Catering", "invoiceNumber": "3307", "poNumber": "4410-B",
               "invoiceDate": "2026-01-20", "dueDate": "2026-02-04", "currency": "USD",
               "subtotal": "1890.00", "taxTotal": "155.93", "total": "2045.93", "lineCount": 6, "isInvoice": True}},
    {"file": "06-credit-terms-cad.pdf", "lines": [
        "Maple Ridge Hardware Inc.", "Vancouver BC", "", "INVOICE No. MR-2026-00058", "Invoice Date: 2026/03/09   Due Date: 2026/04/08", "",
        "Cordless drill kit     3   189.99   569.97",
        "Drill bit set          3    24.50    73.50", "",
        "Subtotal  643.47", "GST 5%  32.17", "PST 7%  45.04", "Total (CAD)  720.68"],
     "label": {"vendorName": "Maple Ridge Hardware Inc.", "invoiceNumber": "MR-2026-00058", "poNumber": None,
               "invoiceDate": "2026-03-09", "dueDate": "2026-04-08", "currency": "CAD",
               "subtotal": "643.47", "taxTotal": "77.21", "total": "720.68", "lineCount": 2, "isInvoice": True}},
    {"file": "07-not-an-invoice.pdf", "lines": [
        "Quarterly team update", "", "Hi all,", "Here is a summary of Q1 progress: three new customers,",
        "two hires, and the office move planned for May.", "", "Thanks, Priya"],
     "label": {"isInvoice": False}},
    {"file": "08-quote-not-invoice.pdf", "lines": [
        "Bluewater Pools", "QUOTATION Q-1189", "Valid until 2026-05-01", "",
        "Pool resurfacing   1   8,400.00", "", "Estimated total USD 8,400.00", "This is a quote, not a request for payment."],
     "label": {"isInvoice": False}},
]

def pdf(lines):
    def esc(t): return t.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    body = "BT /F1 10 Tf 13 TL 56 760 Td " + " ".join(f"({esc(l)}) Tj T*" for l in lines) + " ET"
    stream = body.encode("latin-1")
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
            b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>"]
    out = bytearray(b"%PDF-1.4\n"); offs = []
    for i, o in enumerate(objs, 1):
        offs.append(len(out)); out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    x = len(out); out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for o in offs: out += b"%010d 00000 n \n" % o
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, x)
    return bytes(out)

labels = {}
for s in SAMPLES:
    (OUT / "samples" / s["file"]).write_bytes(pdf(s["lines"]))
    labels[s["file"]] = s["label"]
(OUT / "labels.json").write_text(json.dumps(labels, indent=2) + "\n")
print(f"wrote {len(SAMPLES)} samples")
