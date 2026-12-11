
import { check, sleep } from 'k6';
import {
  get,
  put,
  del,
  randomProductId,
  userId,
} from '../lib/config.js';

const vus = Number(__ENV.VUS || 20);
const ramp = __ENV.RAMP_UP || '2m';
const hold = __ENV.HOLD || '5m';
const down = __ENV.RAMP_DOWN || '1m';
const thinkTime = Number(__ENV.THINK_TIME || 0.2);

export const options = {
  scenarios: {
    mixed: {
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
    // Overall HTTP error rate
    http_req_failed: ['rate<0.01'],

    // Product GET
    'http_req_duration{name:get_product}': [
      'p(95)<1000',
      'p(99)<2000',
    ],

    // Cart GET
    'http_req_duration{name:get_cart}': [
      'p(95)<1000',
      'p(99)<2000',
    ],

    // Cart PUT
    'http_req_duration{name:put_cart_item}': [
      'p(95)<1000',
      'p(99)<2000',
    ],

    // Cart DELETE
    'http_req_duration{name:delete_cart}': [
      'p(95)<1000',
      'p(99)<2000',
    ],
  },
};

export default function () {
  const uid = userId('k6-mixed');
  const pid = randomProductId();

  // Workload distribution:
  // 60% Product GET
  // 20% Cart GET
  // 15% Cart PUT
  // 5%  Cart DELETE

  const choice = Math.random();

  if (choice < 0.60) {
    const res = get(
      `/api/products/${pid}`,
      'get_product'
    );

    check(res, {
      'product GET is 2xx': (r) =>
        r.status >= 200 && r.status < 300,
    });

  } else if (choice < 0.80) {
    const res = get(
      `/api/carts/${uid}`,
      'get_cart'
    );

    check(res, {
      'cart GET is 2xx': (r) =>
        r.status >= 200 && r.status < 300,
    });

  } else if (choice < 0.95) {
    const res = put(
      `/api/carts/${uid}/items/${pid}`,
      { quantity: 1 },
      'put_cart_item'
    );

    check(res, {
      'cart PUT is 2xx': (r) =>
        r.status >= 200 && r.status < 300,
    });

  } else {
    const res = del(
      `/api/carts/${uid}`,
      'delete_cart'
    );

    check(res, {
      'cart DELETE is 2xx': (r) =>
        r.status >= 200 && r.status < 300,
    });
  }

  sleep(thinkTime);
}

