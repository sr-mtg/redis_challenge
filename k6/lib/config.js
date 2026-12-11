import http from 'k6/http';

export const BASE_URL = (__ENV.BASE_URL || 'https://asa.zayb.ir').replace(/\/+$/, '');
export const PRODUCT_ID_MIN = Number(__ENV.PRODUCT_ID_MIN || 1);
export const PRODUCT_ID_MAX = Number(__ENV.PRODUCT_ID_MAX || 10000);
export const REQUEST_TIMEOUT = __ENV.REQUEST_TIMEOUT || '10s';

export const COMMON_HEADERS = {
  'Accept': 'application/json',
  'Content-Type': 'application/json',
};

export function get(path, name) {
  return http.get(`${BASE_URL}${path}`, {
    headers: COMMON_HEADERS,
    timeout: REQUEST_TIMEOUT,
    tags: { name },
  });
}

export function put(path, body, name) {
  return http.put(`${BASE_URL}${path}`, JSON.stringify(body), {
    headers: COMMON_HEADERS,
    timeout: REQUEST_TIMEOUT,
    tags: { name },
  });
}

export function del(path, name) {
  return http.del(`${BASE_URL}${path}`, null, {
    headers: COMMON_HEADERS,
    timeout: REQUEST_TIMEOUT,
    tags: { name },
  });
}

export function randomProductId() {
  return Math.floor(Math.random() * (PRODUCT_ID_MAX - PRODUCT_ID_MIN + 1)) + PRODUCT_ID_MIN;
}

// Unique per VU/iteration to avoid concurrent users modifying the same cart.
export function userId(prefix = 'k6') {
  return `${prefix}-${__VU}-${__ITER}`;
}
