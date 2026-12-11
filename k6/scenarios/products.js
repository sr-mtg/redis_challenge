import { check, sleep } from 'k6';
import { get, randomProductId } from '../lib/config.js';

const vus = Number(__ENV.VUS || 10);
const ramp = __ENV.RAMP_UP || '1m';
const hold = __ENV.HOLD || '3m';
const down = __ENV.RAMP_DOWN || '1m';

export const options = {
  scenarios: {
    products: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: ramp, target: vus },
        { duration: hold, target: vus },
        { duration: down, target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{ name:get_product }': ['p(95)<750', 'p(99)<1500'],
  },
};

export default function () {
  const res = get(`/api/products/${randomProductId()}`, 'get_product');
  check(res, { 'GET product is 2xx': (r) => r.status >= 200 && r.status < 300 });
  sleep(Number(__ENV.THINK_TIME || 0.2));
}
