// k6 load test: the three-step invoice upload (reserve slot → PUT file → register).
//   k6 run -e BASE_URL=https://staging.example.com -e SESSION="__session=..." scripts/load/invoice-upload.js
// Needs a signed-in session cookie from a staging test user (Clerk sessions
// are short-lived; refresh it for longer runs). Every upload counts against
// the workspace's invoice quota and triggers AI extraction: use a staging
// workspace on a large plan with AI_PROVIDER=mock.
import http from 'k6/http';
import { check, fail } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const SESSION = __ENV.SESSION;
const pdf = open('../../e2e/fixtures/sample-invoice.pdf', 'b');

export const options = {
  vus: Number(__ENV.VUS || 3),
  duration: __ENV.DURATION || '1m',
  thresholds: {
    'http_req_duration{step:slot}': ['p(95)<800'],
    'http_req_duration{step:register}': ['p(95)<1500'],
    checks: ['rate>0.98'],
  },
};

export function setup() {
  if (!SESSION) fail('Set SESSION to a signed-in cookie header value.');
}

export default function iteration() {
  const headers = { 'Content-Type': 'application/json', Cookie: SESSION };
  const name = `load-${__VU}-${__ITER}-${Date.now()}.pdf`;
  const slotRes = http.post(`${BASE_URL}/api/invoices/uploads`, JSON.stringify({ files: [{ name, size: pdf.byteLength, type: 'application/pdf' }] }), { headers, tags: { step: 'slot' } });
  if (!check(slotRes, { 'slot reserved': (r) => r.status === 200 })) return;
  const slot = slotRes.json('slots.0');
  if (!slot || !slot.ok) return;

  const url = slot.upload.url.startsWith('http') ? slot.upload.url : `${BASE_URL}${slot.upload.url}`;
  const putRes = http.put(url, pdf, { headers: { ...slot.upload.headers, Cookie: SESSION }, tags: { step: 'put' } });
  if (!check(putRes, { 'file stored': (r) => r.status >= 200 && r.status < 300 })) return;

  const regRes = http.post(`${BASE_URL}/api/invoices`, JSON.stringify({ documentIds: [slot.documentId] }), { headers, tags: { step: 'register' } });
  check(regRes, { 'registered': (r) => r.status === 202 });
}
