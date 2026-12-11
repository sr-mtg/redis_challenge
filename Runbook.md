<!-- Direction: RTL; language: Persian -->
# Runbook عملیاتی سرویس Shop Catalog

**دامنه:** `asa.zayb.ir`  
**سرویس Swarm:** `shop_catalog-api`  
**کاربرد:** راهنمای On-call برای تشخیص، مهار، بازیابی و تأیید Incidentها  
**وضعیت سند:** نسخه عملیاتی اولیه؛ مقادیر داخل `<...>` باید با مقادیر واقعی جایگزین شوند.

---

## ۱. هدف و قواعد استفاده

این Runbook برای زمانی است که سرویس از دسترس خارج شده، خطا می‌دهد، کند شده یا یکی از اجزای زیرساخت دچار اختلال شده است.

ترتیب کار در هر Incident:
1. **تشخیص:** مشخص کن کدام لایه مشکل دارد.
2. **تعیین دامنه اثر:** فقط یک Replica یا کل سرویس؟ یک نود یا چند نود؟
3. **مهار:** از گسترش مشکل جلوگیری کن؛ تغییرات هم‌زمان و غیرضروری انجام نده.
4. **بازیابی:** کوچک‌ترین اقدام کم‌ریسک را انجام بده.
5. **اعتبارسنجی:** درخواست واقعی و وابستگی‌ها را هم بررسی کن.
6. **ثبت:** زمان، فرمان‌ها، خروجی‌ها و تغییرات را ثبت کن.

**قانون مهم:** در زمان Incident، چند متغیر را هم‌زمان تغییر نده. قبل از Restart یا Failover، وضعیت فعلی را ثبت کن. روی Redis Primary، داده‌ها و نقش‌ها را بدون بررسی تغییر نده.

---

## ۲. معماری و نقش سرورها

هر سرور حداقل ۴ vCPU و ۸ GB RAM دارد.

| سرور | نقش Swarm | سرویس‌های اصلی |
|---|---|---|
| Server 1 | Manager، وضعیت Drain | Nginx، Redis Primary |
| Server 2 | Manager، قابل زمان‌بندی | Nginx، API Replica 1، Redis Replica |
| Server 3 | Manager، قابل زمان‌بندی | API Replica 2، Sentinel |

سه Sentinel روی سه سرور در نظر گرفته شده‌اند. تعداد و Quorum واقعی را از کانفیگ زنده بررسی کن؛ مقدار متداول برای سه Sentinel، برابر ۲ است.

### مسیر درخواست

```text
Client
  |
  v
Arvan DNS / CDN (دو IP با وزن 50/50)
  |
  +----------------------+
  |                      |
  v                      v
Nginx - Server 1      Nginx - Server 2
  |                      |
  +----------+-----------+
             |
        Nginx Upstream
         Round Robin
             |
       +-----+-----+
       |           |
       v           v
    API Replica 1  API Replica 2
     Server 2       Server 3
       |
       v
 Redis Primary <----> Redis Replica
       ^
       |
 Redis Sentinel (monitor / failover)
```

**توجه:** در معماری فعلی مستندشده، ورودی با DNS Load Balancing آروان و دو Nginx است. طرح HAProxy + Keepalived + VIP فقط گزینه جایگزین بررسی‌شده است و نباید در زمان Incident فرض کنیم حتماً پیاده‌سازی شده است.

### پورت‌های مهم

| سرویس | پورت | دسترسی موردنیاز |
|---|---:|---|
| HTTP/HTTPS ورودی | 80/443 | از سمت کاربران / CDN، مطابق تنظیم واقعی |
| API | `<API_PORT>` | از Nginxها و اجزای مجاز |
| Redis | 6379/TCP | API، Replica و Sentinelهای مجاز |
| Sentinel | 26379/TCP | API در صورت استفاده از Sentinel و Sentinelهای دیگر |
| Swarm manager | 2377/TCP | فقط بین نودهای Swarm |
| Swarm gossip | 7946/TCP و UDP | فقط بین نودهای Swarm |
| Swarm overlay | 4789/UDP | فقط بین نودهای Swarm |

پورت‌های داخلی Redis و Swarm را به اینترنت عمومی باز نکن.

---

## ۳. چک‌لیست اولیه هر Incident

ابتدا زمان شروع، پیام خطا، دامنه و آخرین تغییر را ثبت کن. سپس از یک ماشین خارج از کلاستر و از داخل سرورها تست بگیر.

### ۳.۱. تست مسیر عمومی

```bash
dig +short A asa.zayb.ir
curl -sS -o /dev/null -w \
'HTTP=%{http_code} connect=%{time_connect}s total=%{time_total}s\\n' \
https://asa.zayb.ir/health/ready
```

مسیر Health را با Endpoint واقعی برنامه تطبیق بده. اگر `/health/ready` در نسخه Deployشده وجود ندارد، از Endpoint واقعی استفاده کن.

### ۳.۲. وضعیت Swarm

روی یکی از Managerهای در دسترس:

```bash
docker node ls
docker service ls
docker service ps shop_catalog-api --no-trunc
docker service inspect shop_catalog-api
```

انتظار: سه Manager در وضعیت مناسب باشند و سرویس API دو Replica سالم داشته باشد. Server 1 عمداً Drain است؛ این وضعیت به‌تنهایی Incident نیست.

### ۳.۳. وضعیت منابع Host و Container

```bash
uptime
free -h
df -h
docker stats --no-stream
vmstat 1 5
iostat -xz 1 5
```

اگر ابزار `iostat` نصب نیست، بسته `sysstat` لازم است. `docker stats` فقط Containerها را نشان می‌دهد و Redis/Nginxای که مستقیم روی Host اجرا شده‌اند در آن دیده نمی‌شوند.

---

## ۴. Incident: وب‌سایت یا API در دسترس نیست

**علائم:** Timeout، خطای 502/503/504، Connection refused یا خطای Health Check.

### تشخیص

1. DNS را بررسی کن:

```bash
dig +short A asa.zayb.ir
```

2. هر Nginx را جداگانه تست کن:

```bash
curl -sS -I http://<NGINX_SERVER_1_IP>/
curl -sS -I http://<NGINX_SERVER_2_IP>/
```

در صورت استفاده از HTTPS یا Host-based routing، تست را با Host header و TLS متناسب با کانفیگ واقعی انجام بده.

3. وضعیت Nginx:

```bash
sudo nginx -t
sudo systemctl status nginx --no-pager
sudo journalctl -u nginx -n 100 --no-pager
sudo tail -n 100 /var/log/nginx/error.log
```

4. از Nginx به هر Backend تست بگیر:

```bash
nc -vz <SERVER_2_PRIVATE_IP> <API_PORT>
nc -vz <SERVER_3_PRIVATE_IP> <API_PORT>
curl -v http://<API_BACKEND_IP>:<API_PORT>/<HEALTH_PATH>
```

5. وضعیت API در Swarm:

```bash
docker service ps shop_catalog-api --no-trunc
docker service inspect shop_catalog-api \
  --format '{{json .Spec.Mode}} {{json .Spec.TaskTemplate.Resources}}'
```

### تفسیر سریع

- هر دو Nginx خراب‌اند: ورودی عمومی، DNS/CDN یا مشکل مشترک شبکه را بررسی کن.
- فقط یک Nginx خراب است: همان نود، سرویس Nginx و مسیر شبکه‌اش را بررسی کن.
- Nginx سالم است ولی هر دو Backend در دسترس نیستند: Swarm، API و شبکه داخلی را بررسی کن.
- Backend TCP وصل می‌شود ولی Health ناموفق است: لاگ و وابستگی‌های برنامه، به‌خصوص Redis را بررسی کن.
- فقط یک Backend خراب است: سلامت Backend دیگر را حفظ کن و علت Replica خراب را جداگانه بررسی کن.

### بازیابی کم‌ریسک

اگر فقط Nginx مشکل دارد و کانفیگ معتبر است:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

اگر یک Task برنامه خراب است، ابتدا علت را از `docker service ps` و لاگ‌ها پیدا کن. Restart کورکورانه کل Stack انجام نده. پس از رفع علت، Swarm باید Task را طبق Desired State دوباره ایجاد کند.

### تأیید

- هر دو Backend پاسخ Health معتبر بدهند.
- Nginx هر دو مقصد را درست Proxy کند.
- درخواست از مسیر عمومی موفق باشد.
- نرخ 5xx و Latency به وضعیت عادی برگردد.

---

## ۵. Incident: یکی از Replicaهای برنامه Down شده است

**علائم:** تعداد Replica کمتر از ۲، Task در وضعیت `Rejected`، `Failed` یا `Shutdown`.

### تشخیص

```bash
docker service ls
docker service ps shop_catalog-api --no-trunc
docker service inspect shop_catalog-api
```

شناسه Task/Container را از خروجی پیدا کن و لاگ آن را بررسی کن:

```bash
docker logs --tail 200 <CONTAINER_ID>
```

اگر Container دیگر وجود ندارد، از لاگ‌های برنامه در Loki/Grafana استفاده کن.

روی نود مقصد:

```bash
docker ps -a
docker system df
df -h
free -h
```

### علت‌های متداول

- خطای Startup یا تنظیمات Environment؛
- دسترسی نداشتن به Redis؛
- Image یا Tag ناموجود / Pull ناموفق؛
- پر شدن دیسک یا کمبود RAM؛
- خطای Health Check؛
- محدودیت منابع یا CPU Throttling.

### بازیابی

اول علت را رفع کن. سپس وضعیت Desired State و تعداد Replicaها را دوباره بررسی کن:

```bash
docker service ps shop_catalog-api
docker service ls
```

اگر Task به‌دلیل Image اشتباه Deploy شده، به نسخه سالم قبلی Rollback کن؛ اما فقط پس از شناسایی Tag سالم و روش Deploy واقعی. از اجرای `docker service rollback` بدون بررسی نسخه و تغییرات قبلی خودداری کن.

### تأیید

باید دو Replica در وضعیت Running باشند و هر دو از مسیر Nginx پاسخ موفق بدهند.

---

## ۶. Incident: Redis Primary در دسترس نیست

**علائم:** خطاهای اتصال Redis در برنامه، Timeout، `Connection refused` یا قطع شدن Socket.

### مرحله اول: وضعیت هر دو Redis را بررسی کن

روی هر Redis Host:

```bash
sudo systemctl status redis-server --no-pager
sudo ss -lntp | grep 6379
```

با احراز هویت:

```bash
export REDIS_PASSWORD='<REDIS_PASSWORD>'
REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli \
  -h <REDIS_HOST> -p 6379 PING

REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli \
  -h <REDIS_HOST> -p 6379 INFO replication
```

انتظار در حالت عادی:
- Primary مقدار `role:master` داشته باشد.
- Replica مقدار `role:slave` یا `role:replica` داشته باشد و به Primary متصل باشد.

### مرحله دوم: وضعیت Sentinel

```bash
export SENTINEL_PASSWORD='<SENTINEL_PASSWORD>'
REDISCLI_AUTH="$SENTINEL_PASSWORD" redis-cli \
  -h <SENTINEL_HOST> -p 26379 SENTINEL masters

REDISCLI_AUTH="$SENTINEL_PASSWORD" redis-cli \
  -h <SENTINEL_HOST> -p 26379 \
  SENTINEL get-master-addr-by-name <MASTER_NAME>
```

اگر Sentinel احراز هویت جداگانه ندارد، روش اتصال را مطابق تنظیم واقعی آن تغییر بده. اگر ACL username تعریف شده، گزینه `--user <USERNAME>` را هم اضافه کن.

### مرحله سوم: بررسی سه Sentinel

از هر سه Sentinel وضعیت Master را بگیر و نتیجه را مقایسه کن. همچنین لاگ‌ها را بررسی کن:

```bash
sudo journalctl -u redis-sentinel -n 150 --no-pager
```

یا نام Unit واقعی Sentinel را جایگزین کن.

### تصمیم بازیابی

- اگر Primary زنده است ولی یک Sentinel آن را نمی‌بیند، ابتدا شبکه، Firewall و تنظیمات Sentinel را بررسی کن.
- اگر Primary واقعاً از دسترس خارج شده و Sentinelها با Quorum تصمیم گرفته‌اند، آدرس Primary جدید را از Sentinel بگیر.
- اگر Failover انجام شده، برنامه باید بتواند Primary جدید را کشف کند. اگر برنامه فقط به IP ثابت Primary قبلی وصل است، ممکن است نیاز به اصلاح Connection Configuration یا Reconnect داشته باشد.
- اگر وضعیت نقش‌ها بین Sentinelها متناقض است، هیچ‌کدام را دستی Promote نکن تا وضعیت داده و تصمیم Sentinel روشن شود.

**هشدار داده:** Replication پیش‌فرض Redis غیرهم‌زمان است. در Failover ممکن است آخرین Writeها هنوز به Replica نرسیده باشند. قبل از هر عملیات دستی، نقش‌ها و میزان همگام‌سازی را بررسی کن.

### تأیید

```bash
REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli \
  -h <CURRENT_PRIMARY_IP> -p 6379 INFO replication
```

سپس از خود برنامه یک عملیات Read و یک عملیات Write کنترل‌شده انجام بده و لاگ خطای Redis را بررسی کن.

---

## ۷. Incident: Redis Replica از Primary جدا شده است

**علائم:** `master_link_status:down` یا افزایش زمان آخرین ارتباط با Master.

### تشخیص

```bash
REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli \
  -h <REPLICA_IP> -p 6379 INFO replication

nc -vz <PRIMARY_IP> 6379
```

موارد زیر را بررسی کن:
- اتصال TCP از Replica به Primary؛
- Firewall و Bind Address؛
- لاگ Redis روی هر دو Host؛
- تنظیمات `replicaof` و احراز هویت Replication؛
- وضعیت Disk و RAM.

### بازیابی

ابتدا ارتباط و علت قطع شدن را رفع کن. Redis معمولاً تلاش می‌کند Replication را دوباره برقرار کند. قبل از اجرای `REPLICAOF`، `SLAVEOF`، `FLUSHALL` یا حذف داده‌ها، وضعیت نقش‌ها و داده‌ها را دقیق بررسی کن؛ این دستورات می‌توانند باعث از دست رفتن داده یا تغییر توپولوژی شوند.

### تأیید

در خروجی `INFO replication` روی Replica، اتصال به Master باید برقرار باشد و وضعیت Sync به حالت عادی برسد.

---

## ۸. Incident: یک Swarm Manager از دسترس خارج شده است

**علائم:** یک Node در `docker node ls` وضعیت `Down` یا `Unreachable` دارد.

### اثر مورد انتظار

در Swarm سه‌Manager، برای Quorum حداقل دو Manager لازم است. از دست رفتن یک Manager معمولاً Quorum را حفظ می‌کند؛ از دست رفتن دو Manager باعث از دست رفتن Quorum و اختلال در عملیات مدیریتی کلاستر می‌شود. Taskهای در حال اجرای نودهای دیگر لزوماً همان لحظه متوقف نمی‌شوند.

### تشخیص

```bash
docker node ls
docker info
```

روی نود مشکل‌دار:

```bash
sudo systemctl status docker --no-pager
sudo journalctl -u docker -n 150 --no-pager
df -h
free -h
```

ارتباط شبکه و پورت‌های Swarm را بین نودها بررسی کن: TCP/2377، TCP/UDP/7946 و UDP/4789.

### بازیابی

- ابتدا خود Host، Docker daemon و شبکه را بازیابی کن.
- اگر دو Manager سالم‌اند، از اجرای دستورهای تغییر عضویت کلاستر بدون نیاز خودداری کن.
- اگر Quorum از دست رفته، قبل از هر اقدام Force-new-cluster، وضعیت همه Managerها و مستندات بازیابی Swarm را بررسی کن. اجرای اشتباه این عملیات می‌تواند وضعیت کلاستر را پیچیده‌تر کند.
- پس از برگشت نود، وضعیت آن را در `docker node ls` بررسی کن.

### تأیید

سه Manager باید دوباره در وضعیت `Ready` دیده شوند؛ Server 1 در این معماری همچنان می‌تواند `Drain` باشد.

---

## ۹. Incident: Nginx یا یکی از IPهای DNS مشکل دارد

**علائم:** بخشی از کاربران به سرویس دسترسی دارند و بخشی خطا می‌گیرند؛ یا یکی از Nginxها پاسخ نمی‌دهد.

### تشخیص

```bash
dig +short A asa.zayb.ir

curl -I http://<NGINX_1_IP>/
curl -I http://<NGINX_2_IP>/
```

در صورت نیاز، با Host header دامنه را تست کن:

```bash
curl -I -H 'Host: asa.zayb.ir' http://<NGINX_IP>/
```

لاگ هر دو Nginx را مقایسه کن:

```bash
sudo tail -n 200 /var/log/nginx/access.log
sudo tail -n 200 /var/log/nginx/error.log
```

### بازیابی

- اگر فقط یک Nginx خراب است، همان Host یا Nginx را تعمیر کن.
- وضعیت Health Check و حذف IP معیوب را در پنل آروان بررسی کن.
- اگر CDN/DNS هنوز IP خراب را برمی‌گرداند، وضعیت Health Check، TTL و Cache را بررسی کن.
- IP سالم و مسیر Backend آن را حفظ کن؛ قبل از تغییر DNS، اثر Cache شدن پاسخ‌ها را در نظر بگیر.

### تأیید

هر دو Nginx باید پاسخ معتبر بدهند و لاگ هر دو نشان دهد درخواست‌ها به Backendهای سالم می‌رسند. مشاهده دو IP در `dig` به‌تنهایی اثبات توزیع برابر ترافیک واقعی نیست.

---

## ۱۰. Incident: افزایش Latency یا CPU در زمان Load

**علائم:** افزایش P95/P99، افزایش 5xx/Timeout، CPU بالا یا کند شدن API.

### جمع‌آوری شواهد

روی هر سه Host:

```bash
uptime
mpstat -P ALL 1
vmstat 1
iostat -xz 1
pidstat -u -p ALL 1
pidstat -d -p ALL 1
```

برای Containerها:

```bash
docker stats
docker service ps shop_catalog-api
```

برای CPU Throttling کانتینر API:

```bash
docker exec <CONTAINER_ID> cat /sys/fs/cgroup/cpu.stat
```

دو بار با فاصله ۱۰ تا ۳۰ ثانیه خروجی `cpu.stat` بگیر و اختلاف `nr_throttled` و `throttled_usec` را بررسی کن. بالا بودن مقدار تجمعی به‌تنهایی اثبات مشکل فعلی نیست.

برای Redis:

```bash
REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli \
  -h <REDIS_HOST> -p 6379 INFO clients

REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli \
  -h <REDIS_HOST> -p 6379 INFO memory

REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli \
  -h <REDIS_HOST> -p 6379 INFO stats

REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli \
  -h <REDIS_HOST> -p 6379 INFO replication
```

### نحوه تحلیل

- `r` در `vmstat`: صف Taskهای آماده اجرا؛ آن را در طول زمان و نسبت به تعداد Coreها تحلیل کن.
- `wa`: زمان انتظار CPU برای I/O؛ مقدار پایین در چند نمونه، گلوگاه Disk را کمتر محتمل می‌کند اما رد قطعی نمی‌کند.
- `iostat %util` و `await`: برای تشخیص فشار و تأخیر دیسک.
- `pidstat`: مشخص می‌کند کدام Process مثل `dotnet`، `nginx` یا `redis-server` CPU مصرف می‌کند.
- `mpstat`: مشخص می‌کند فشار روی یک Core متمرکز است یا همه Coreها.
- `cpu.stat`: افزایش شمارنده‌های Throttling می‌تواند نشان دهد کانتینر به CPU limit رسیده است.
- `docker stats`: CPU کانتینر را نشان می‌دهد؛ حدود ۱۰۰٪ تقریباً معادل یک Core است، نه تمام CPU یک Host چهار هسته‌ای.

### نکته مختص این زیرساخت

Server 2 میزبان Nginx، Redis Replica و API Replica است؛ بنابراین در Load بالا امکان رقابت این Processها بر سر CPU وجود دارد. این فقط یک فرضیه عملیاتی است؛ با `pidstat` و متریک‌های هم‌زمان باید اثبات شود.



---

## ۱۱. Incident: Deploy ناموفق یا نسخه جدید مشکل‌دار است

### قبل از Deploy

این موارد باید در Change Record ثبت شده باشند:
- Tag دقیق Image جدید؛
- Tag آخرین نسخه سالم؛
- تعداد Replicaها و Resource Limits؛
- فایل Stack/Compose مورد استفاده؛
- روش واقعی Deploy؛
- نتیجه تست CI؛
- روش Rollback تأییدشده.

### بررسی بعد از Deploy

```bash
docker service ls
docker service ps shop_catalog-api --no-trunc
docker service inspect shop_catalog-api
```

سپس Health هر دو Replica و درخواست عمومی را بررسی کن.

### Rollback

روش Rollback باید با روش Deploy واقعی پروژه تطبیق داده شود. اگر سرویس با `docker stack deploy` مدیریت می‌شود، فایل Stack و Image Tag قبلی را بازیابی و همان روش استاندارد را اجرا کن. اگر با `docker service update` منتشر شده، از تاریخچه و نسخه سالم اطمینان حاصل کن.

**تا وقتی نام Stack، فایل Deploy و Tag سالم مشخص نشده‌اند، دستور Rollback عمومی را روی Production اجرا نکن.**

---

## ۱۲. چک‌لیست پایان Incident

- [ ] علت اصلی یا محتمل Incident ثبت شده است.
- [ ] وضعیت هر سه Host بررسی شده است.
- [ ] وضعیت Swarm و تعداد Replicaها سالم است.
- [ ] هر دو Nginx پاسخ معتبر می‌دهند.
- [ ] Redis Primary و Replica نقش صحیح دارند.
- [ ] Sentinelها وضعیت Master یکسان و قابل قبول گزارش می‌کنند.
- [ ] Health Check برنامه موفق است.
- [ ] نرخ خطا و Latency به محدوده عادی برگشته است.
- [ ] لاگ خطاهای جدید مشاهده نمی‌شود.
- [ ] تغییرات انجام‌شده و زمان هر اقدام ثبت شده است.
- [ ] نیاز به Postmortem یا اقدام پیشگیرانه مشخص شده است.

---
