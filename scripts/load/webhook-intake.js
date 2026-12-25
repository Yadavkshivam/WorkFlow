// k6 load test: signed lead webhook intake (POST /api/public/leads/:publicId).
//   k6 run -e BASE_URL=https://staging.example.com -e PUBLIC_ID=... -e SECRET=... scripts/load/webhook-intake.js
// Run against staging, never production. The route allows 120 requests per
// minute per source, so 429s above that rate are expected and counted apart.
import http from 'k6/http';
import crypto from 'k6/crypto';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const PUBLIC_ID = __ENV.PUBLIC_ID;
const SECRET = __ENV.SECRET;
const rateLimited = new Counter('rate_limited');

export const options = {
  scenarios: {
    steady: { executor: 'constant-arrival-rate', rate: Number(__ENV.RATE || 2), timeUnit: '1s', duration: __ENV.DURATION || '1m', preAllocatedVUs: 10, maxVUs: 50 },
  },
  thresholds: {
    'http_req_failed{expected_response:true}': ['rate<0.01'],
    'http_req_duration{expected_response:true}': ['p(95)<800', 'p(99)<2000'],
  },
};

export function setup() {
  if (!PUBLIC_ID || !SECRET) throw new Error('Set PUBLIC_ID and SECRET (from a webhook lead source on staging).');
}

export default function iteration() {
  const id = `${__VU}-${__ITER}-${Date.now()}`;
  const body = JSON.stringify({ name: `Load ${id}`, email: `load-${id}@example.com`, company: 'k6', message: 'Load test lead', external_id: id });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = `v1=${crypto.hmac('sha256', SECRET, `${timestamp}.${body}`, 'hex')}`;
  const res = http.post(`${BASE_URL}/api/public/leads/${PUBLIC_ID}`, body, {
    headers: { 'Content-Type': 'application/json', 'x-nextflow-timestamp': String(timestamp), 'x-nextflow-signature': signature, 'Idempotency-Key': id },
    responseCallback: http.expectedStatuses(200, 201, 429),
  });
  if (res.status === 429) rateLimited.add(1);
  check(res, { 'accepted or rate limited': (r) => [200, 201, 429].includes(r.status) });
}
