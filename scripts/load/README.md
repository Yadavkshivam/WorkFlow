# Load tests (k6)

Run against **staging**, never production. Install k6: https://k6.io/docs/get-started/installation/

| Script | What it hits | Needs |
|---|---|---|
| `webhook-intake.js` | Signed lead webhook | `PUBLIC_ID`, `SECRET` of a webhook lead source |
| `form-intake.js` | Public lead form | `PUBLIC_ID` of a form source |
| `invoice-upload.js` | Slot → PUT → register | `SESSION` cookie of a staging test user |

```bash
k6 run -e BASE_URL=https://staging.example.com -e PUBLIC_ID=... -e SECRET=... -e RATE=2 scripts/load/webhook-intake.js
```

Thresholds (p95 latency, error rate) are in each script; k6 exits non-zero when
one is missed. 429 responses are expected above the documented rate limits and
are counted apart from errors. Watch the Usage page and Sentry while it runs.
