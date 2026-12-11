import { check, sleep } from 'k6';
import { get, put, del, randomProductId, userId } from '../lib/config.js';

const vus = Number(__ENV.VUS || 10);

export const options = {
  scenarios: {
    carts: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: __ENV.RAMP_UP || '1m', target: vus },
        { duration: __ENV.HOLD || '3m', target: vus },
        { duration: __ENV.RAMP_DOWN || '1m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{ name:get_cart }': ['p(95)<750'],
    'http_req_duration{ name:put_cart_item }': ['p(95)<750'],
    'http_req_duration{ name:delete_cart }': ['p(95)<750'],
  },
};

export default function () {
  const uid = userId('k6-cart');
  const pid = randomProductId();

  const read = get(`/api/carts/${uid}`, 'get_cart');
  check(read, { 'GET cart is 2xx': (r) => r.status >= 200 && r.status < 300 });

  const write = put(`/api/carts/${uid}/items/${pid}`, { quantity: 1 }, 'put_cart_item');
  check(write, { 'PUT cart item is 2xx': (r) => r.status >= 200 && r.status < 300 });

  const remove = del(`/api/carts/${uid}`, 'delete_cart');
  check(remove, { 'DELETE cart is 2xx': (r) => r.status >= 200 && r.status < 300 });

  sleep(Number(__ENV.THINK_TIME || 0.2));
}
