import { check, sleep } from 'k6';
import { get, put, del, randomProductId, userId } from '../lib/config.js';

export const options = {
  vus: 1,
  iterations: 1,
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<1500'],
  },
};

export default function () {
  const uid = userId('k6-smoke');
  const pid = randomProductId();

  const ready = get('/health/ready', 'readiness');
  check(ready, { 'readiness is 200': (r) => r.status === 200 });

  const live = get('/health/live', 'liveness');
  check(live, { 'liveness is 200': (r) => r.status === 200 });

  const product = get(`/api/products/${pid}`, 'get_product');
  check(product, { 'product endpoint is 2xx': (r) => r.status >= 200 && r.status < 300 });

  const cartRead = get(`/api/carts/${uid}`, 'get_cart');
  check(cartRead, { 'cart read is 2xx': (r) => r.status >= 200 && r.status < 300 });

  const cartWrite = put(`/api/carts/${uid}/items/${pid}`, { quantity: 2 }, 'put_cart_item');
  check(cartWrite, { 'cart write is 2xx': (r) => r.status >= 200 && r.status < 300 });

  const cartDelete = del(`/api/carts/${uid}`, 'delete_cart');
  check(cartDelete, { 'cart delete is 2xx': (r) => r.status >= 200 && r.status < 300 });

  sleep(1);
}
