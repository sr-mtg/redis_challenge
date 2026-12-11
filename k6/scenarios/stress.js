import { check, sleep } from 'k6';
import { get, randomProductId } from '../lib/config.js';

export const options = {
  scenarios: {
    stress: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '2m', target: 10 },
        { duration: '2m', target: 20 },
        { duration: '2m', target: 40 },
        { duration: '2m', target: 60 },
        { duration: '2m', target: 80 },
        { duration: '2m', target: 0 },
      ],
      gracefulRampDown: '45s',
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
