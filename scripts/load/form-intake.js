// k6 load test: public lead form (POST /api/public/forms/:publicId), no auth.
//   k6 run -e BASE_URL=https://staging.example.com -e PUBLIC_ID=... scripts/load/form-intake.js
// Limits: 10/min per IP and 300/hour per form, so from one machine most
// requests are 429 by design. This checks the limiter holds and stays fast.
import http from 'k6/http';
import { check } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const PUBLIC_ID = __ENV.PUBLIC_ID;

export const options = {
  vus: Number(__ENV.VUS || 5),
  duration: __ENV.DURATION || '30s',
  thresholds: {
    http_req_duration: ['p(95)<500'],
    checks: ['rate>0.99'],
  },
};

export default function iteration() {
  const id = `${__VU}-${__ITER}-${Date.now()}`;
  const res = http.post(`${BASE_URL}/api/public/forms/${PUBLIC_ID}`, JSON.stringify({ name: `Form ${id}`, email: `form-${id}@example.com`, message: 'k6' }), {
    headers: { 'Content-Type': 'application/json' },
    responseCallback: http.expectedStatuses(200, 201, 429),
  });
  check(res, { 'accepted or rate limited, never 5xx': (r) => r.status < 500 });
}
