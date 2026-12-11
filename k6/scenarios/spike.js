import { check, sleep } from 'k6';
import { get, randomProductId } from '../lib/config.js';

export const options = {
  scenarios: {
    spike: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '30s', target: 5 },
        { duration: '30s', target: 50 },
        { duration: '2m', target: 50 },
        { duration: '30s', target: 5 },
        { duration: '1m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.02'],
  },
};

export default function () {
  const r = get(`/api/products/${randomProductId()}`, 'get_product');
  check(r, { 'product GET is 2xx': (x) => x.status >= 200 && x.status < 300 });
  sleep(0.1);
}
