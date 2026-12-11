# redis_challenge — k6 Load Test Suite

تست بار End-to-End برای Shop Catalog (.NET 10 + Redis) با k6.

## چه چیزهایی تست می‌شوند؟

- HTTP/API: تعداد درخواست‌ها، RPS، latency، P95/P99، خطاها و timeoutها
- Product API: `GET /api/products/{id}` و رفتار Cache-Aside
- Cart API: خواندن، نوشتن آیتم و حذف سبد
- Redis: مصرف CPU/RAM، connections، commands/sec، hit/miss، replication و Sentinel از طریق داشبورد Prometheus/Grafana موجود
- Nginx: تعداد requestها و active connections از Nginx Exporter؛ جزئیات latency و status code در سطح اپلیکیشن از متریک‌های خود برنامه
- زیرساخت: CPU/RAM کانتینرها و host از cAdvisor و Node Exporter

> این بسته فقط درخواست‌های HTTP را از ماشین Load Generator می‌فرستد. متریک‌های Redis و Nginx از Prometheus/Grafana موجود خوانده می‌شوند؛ k6 مستقیماً Redis را benchmark نمی‌کند.

## APIهای مورد استفاده (طبق README پروژه)

- `GET /health/live`
- `GET /health/ready`
- `GET /api/products/{id}`
- `GET /api/carts/{userId}`
- `PUT /api/carts/{userId}/items/{productId}` با بدنه `{"quantity": 2}`
- `DELETE /api/carts/{userId}`

## پیش‌نیازها

روی ماشین خارجی Load Generator نصب k6 باشد. نسخه را چک کنید:

```bash
k6 version
```

## مهم: قبل از تست staging

1. مطمئن شوید `https://asa.zayb.ir` واقعاً به محیط staging اشاره می‌کند، نه production.
2. چون دامنه ممکن است از CDN/Arvan عبور کند، تست از همان مسیر عمومی، CDN و Nginx را هم درگیر می‌کند. اگر هدف تست خود Nginx و origin است، مطمئن شوید CDN cache یا rate limit نتیجه را منحرف نمی‌کند.
3. در صورت نیاز برای تست origin مستقیم، از آدرس staging origin استفاده کنید و هدر Host/TLS را متناسب با تنظیمات Nginx تعیین کنید.
4. زمان تست، تیم را مطلع کنید و روی Redis/DB داده‌های واقعی حساس نگذارید.
5. تست‌های stress و spike را فقط پس از موفقیت smoke و load عادی اجرا کنید.

## متغیرهای محیطی

```bash
export BASE_URL="https://asa.zayb.ir"
export PRODUCT_ID_MIN=1
export PRODUCT_ID_MAX=10000
export REQUEST_TIMEOUT=10s
```

اگر تعداد محصولات Origin متفاوت است، `PRODUCT_ID_MAX` را مطابق `Origin:ProductCount` تنظیم کنید.

## مرحله 1 — Smoke test

فقط یک iteration؛ تمام endpointهای اصلی را با بار ناچیز بررسی می‌کند:

```bash
k6 run -e BASE_URL="$BASE_URL" scenarios/smoke.js
```

اگر readiness، product یا cart endpoint خطا داد، ادامه ندهید تا علت روشن شود.

## مرحله 2 — Product API

ابتدا 10 VU برای 3 دقیقه:

```bash
k6 run \
  -e BASE_URL="$BASE_URL" \
  -e VUS=10 -e RAMP_UP=1m -e HOLD=3m -e RAMP_DOWN=1m \
  scenarios/products.js
```

سپس 25 و 50 VU را فقط اگر مرحله قبل سالم بود اجرا کنید.

### تفکیک Cache Hit و Cache Miss

`PRODUCT_ID_MIN/MAX` را برای اندازه working set تغییر دهید:
- working set کوچک‌تر از cache گرم: تکرار بیشتر IDها و احتمال hit بالاتر
- working set بزرگ‌تر: miss بیشتر و فشار بالاتر روی Origin

برای سنجش تمیز، بین تست‌ها به اندازه TTL محصول (پیش‌فرض 60 ثانیه) صبر کنید یا یک دوره warm-up جدا انجام دهید. از پاک‌کردن Redis مشترک استفاده نکنید.

## مرحله 3 — Cart API

```bash
k6 run \
  -e BASE_URL="$BASE_URL" \
  -e VUS=10 -e RAMP_UP=1m -e HOLD=3m -e RAMP_DOWN=1m \
  scenarios/carts.js
```

هر VU در هر iteration شناسه کاربر یکتا می‌سازد و پس از نوشتن، سبد خودش را حذف می‌کند.

## مرحله 4 — Mixed workload

ترکیب تقریبی:
- 60% Product GET
- 20% Cart GET
- 15% Cart PUT
- 5% Cart DELETE

```bash
k6 run \
  -e BASE_URL="$BASE_URL" \
  -e VUS=20 -e RAMP_UP=2m -e HOLD=5m -e RAMP_DOWN=1m \
  scenarios/mixed.js
```

## مرحله 5 — Stress test

افزایش تدریجی Product GET تا 80 VU:

```bash
k6 run -e BASE_URL="$BASE_URL" scenarios/stress.js
```

این تست را فقط پس از تأیید ظرفیت و هماهنگی تیم اجرا کنید. در صورت افزایش خطا یا latency، تست را متوقف کنید.

## مرحله 6 — Spike test

```bash
k6 run -e BASE_URL="$BASE_URL" scenarios/spike.js
```

ترافیک به‌سرعت از 5 به 50 VU می‌رسد؛ برای مشاهده رفتار جهش ناگهانی است.

## ذخیره خروجی قابل مقایسه

برای هر تست یک JSON مجزا ذخیره کنید:

```bash
mkdir -p results
k6 run --summary-export results/products-10vu.json \
  -e BASE_URL="$BASE_URL" -e VUS=10 scenarios/products.js
```

## مانیتورینگ Grafana هم‌زمان با تست

قبل از اجرای هر تست داشبوردهای زیر را باز کنید و بازه زمانی را روی Last 15 minutes بگذارید:

### Application (`GET /metrics`)

متریک‌های تعریف‌شده در پروژه:
- `http_requests_received_total`
- `http_request_duration_seconds`
- `catalog_cache_requests_total{result="hit|miss|error"}`
- `catalog_origin_requests_total{result="ok|pool_timeout"}`
- `catalog_origin_in_flight`
- `catalog_origin_duration_seconds`
- `cart_operations_total`
- `redis_connected`
- `redis_nodes_known`
- `redis_nodes_connected`
- `redis_operation_duration_seconds`
- `redis_operation_errors_total`

نمونه PromQL:

```promql
sum(rate(http_requests_received_total[1m]))
```

```promql
histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))
```

```promql
sum by (result) (rate(catalog_cache_requests_total[1m]))
```

```promql
sum(rate(catalog_origin_requests_total{result="pool_timeout"}[1m]))
```

```promql
max(catalog_origin_in_flight)
```

```promql
histogram_quantile(0.95, sum by (le, operation) (rate(redis_operation_duration_seconds_bucket[5m])))
```

```promql
sum by (operation, error) (rate(redis_operation_errors_total[1m]))
```

توجه: برای histogram_quantile باید متریک bucket واقعاً در `/metrics` وجود داشته باشد. اگر پروژه فقط summary یا متریک غیر histogram صادر کند، کوئری را بر اساس خروجی واقعی اصلاح کنید.

### Redis Exporter

در داشبورد Redis قبلی:
- Commands/sec
- connected clients
- memory
- hits/misses
- Redis availability
- replication / Sentinel quorum

### Nginx Exporter

از داشبورد Nginx قبلی:
- request rate (بر اساس `nginx_http_requests_total`)
- active / reading / writing / waiting connections
- accepted/handled connection rate

Nginx stub_status به‌تنهایی status code و latency هر upstream را نمی‌دهد. برای تفکیک 2xx/4xx/5xx و upstream response time باید access log را با فرمت مناسب به Prometheus-compatible exporter یا Loki/ELK بفرستید.

### Host و Containers
- CPU و RAM سرورها از Node Exporter
- CPU و RAM کانتینر API از cAdvisor
- restart / container availability

## روش اجرای استاندارد

برای هر مرحله:
1. 2 دقیقه baseline بدون تست ثبت کنید.
2. تست را اجرا کنید.
3. زمان دقیق شروع/پایان و VU را یادداشت کنید.
4. k6 summary و نمودارهای Grafana را ذخیره کنید.
5. قبل از مرحله بعد، اجازه دهید سرویس به وضعیت عادی برگردد.

## معیار توقف

تست را متوقف کنید اگر:
- نرخ خطا بیشتر از 2% شد یا 5xx پیوسته مشاهده شد.
- P95 بیش از 2 برابر baseline شد و پایدار ماند.
- Redis/Sentinel از دسترس خارج شد یا replication مشکل پیدا کرد.
- CPU یا RAM به محدوده بحرانی نزدیک شد.
- سرویس staging برای کاربران/تیم مختل شد.

## محدودیت‌ها

- k6 VU تعداد کاربران مجازی هم‌زمان است، نه RPS ثابت. RPS خروجی به latency و think time وابسته است.
- اجرای تست از URL عمومی، مسیر CDN و Nginx را می‌سنجد؛ لزوماً فقط origin را نمی‌سنجد.
- k6 به‌تنهایی CPU/RAM/Redis metrics را جمع نمی‌کند؛ برای آن‌ها از Prometheus exporters استفاده می‌کنیم.
- تست Redis failover جداگانه است و نباید هم‌زمان با تست فشار اولیه انجام شود.
