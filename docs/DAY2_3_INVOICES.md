# Days 2–3: Invoice intake, review, duplicates and purchase orders

An Operator uploads invoice PDFs or photos. The AI extracts the fields, code
validates them, and the reviewer fixes anything flagged. Possible duplicates and
purchase-order mismatches are flagged with the exact difference. Approval and
CSV export are Day 4.

## How it works

1. **Upload** (`InvoiceUploader`): `POST /api/invoices/uploads` reserves a slot per file. The browser `PUT`s the file to a presigned R2 URL, or in development to `PUT /api/invoices/uploads/[documentId]`.
2. **Register** (`POST /api/invoices`, returns 202): the server reads the stored bytes and checks them:
   - the type is sniffed from the content (PDF, PNG or JPEG only)
   - 10 MB and 10 pages at most
   - the SHA-256 hash rejects an exact re-upload
   It then creates the `Invoice` and queues extraction.
3. **Extract** (`src/modules/invoices/extraction.ts`): runs as the `extract-invoice` Trigger.dev task with 3 retries when `TRIGGER_PROJECT_REF` is set, otherwise inline in development. Claude returns schema-validated JSON with a confidence per field. The document is treated as untrusted data.
4. **Check** (`src/modules/invoices/checks.ts`, pure functions): these run after extraction, after every edit, and when POs change. The results are stored on `Invoice.exceptions`; errors will block approval on Day 4.
   - required fields
   - line sums, and subtotal + tax = total, to the cent
   - due date not before the invoice date
   - duplicates: same vendor + invoice number, or same vendor + total within 7 days
   - 2-way PO match: by PO number, otherwise by vendor and net amount. It reports quantity over the PO and unit-price differences beyond 2% or 1.00, whichever is smaller.
5. **Review** (`/w/[slug]/invoices/[id]`): the document is shown next to editable fields. Fields with confidence below 80% are highlighted amber, and fields with errors red. Saving is version-checked, so two reviewers can't overwrite each other, and every save is audited.

## Configuration

Add to `.env` (or `.env.local`), then **restart `npm run dev`**:

| Variable | Needed for |
| --- | --- |
| `ANTHROPIC_API_KEY` | Real extraction with Claude (`claude-opus-5-5` by default; override with `INVOICE_AI_MODEL`) |
| `INVOICE_AI_PROVIDER=mock` | Local testing without a key: returns fake but consistent fields. Refused in production. |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | Required in production. Without them, development stores files in `.data/storage` (git-ignored). |

With R2, the bucket must be private and needs a CORS rule allowing `PUT` from
your app's origin, because browsers upload directly to it.

Apply the database migration (already applied to the local `nextflow_dev`):

```bash
npx prisma migrate deploy
```

## Check it by hand (about 10 minutes)

Use `INVOICE_AI_PROVIDER=mock` for steps 1–6 so you don't need an API key.

1. Sign in → **Invoices** → drop any PDF. The row goes *Queued → Extracting → Needs review* without reloading the page.
2. Open it. The file shows on the left and the fields on the right. With the mock extractor, *Due date* and *Tax* are highlighted amber (low confidence).
3. Upload **the same file again**. You get an amber message: "This exact file was already uploaded…", with a link to the original.
4. Upload a **different** PDF, open it, and set its vendor and invoice number to match the first invoice → **Save and re-check**. A *Possible duplicate* error appears. Click **Not a duplicate** and the error goes away.
5. **Purchase orders** → **Import CSV** → choose `docs/samples/purchase-orders.csv`. Two POs are imported, and line 5 is reported as `quantity must be a positive number`.
6. Open an invoice and set **PO number** to `PO-100` → save. The PO comparison table appears. Because the mock invoice's quantity and price are above the PO line (1 × 100), you get `QUANTITY_OVER_PO` / `PRICE_MISMATCH` errors with the exact amounts, for example "invoiced 7, ordered 1 (+6)".
7. Edit the line to quantity `1` and unit price `100` (and make the totals agree) → save. The PO errors clear.
8. **Activity** lists `invoice.uploaded`, `invoice.edited`, `invoice.duplicate_resolved` and `purchase_order.created`.
9. Optional: switch `INVOICE_AI_PROVIDER` off, set `ANTHROPIC_API_KEY`, restart, and upload a real invoice to check extraction quality.

## Automated tests

```bash
TEST_DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_test?sslmode=disable npx jest --runInBand
```

- `src/modules/invoices/__tests__/` — validation, duplicate and PO-matching rules, file sniffing, CSV parsing (no database).
- `src/__tests__/invoices.integration.test.ts` — upload → extraction (AI replaced by fixtures) → checks → review → CSV import, plus checks that another workspace cannot read, edit, fill or register anything, and that viewers cannot upload.

## Known limits

- Without Trigger.dev configured, extraction runs inside the web request's process. That is fine locally, but not reliable on serverless hosting. Set `TRIGGER_PROJECT_REF` and `TRIGGER_SECRET_KEY` before deploying.
- The PDF page count is a fast approximation, used only for the 10-page cap.
- A file sent to the local upload route is read into memory before the 10 MB check. That route exists only for local development.
- Matching is 2-way (invoice vs PO). Goods-receipt (3-way) matching is out of scope.
