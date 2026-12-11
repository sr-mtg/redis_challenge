<!-- Direction: RTL; language: Persian -->
# مستند فنی زیرساخت و تست بار سرویس Shop Catalog

**دامنه سرویس:** `asa.zayb.ir`  
**موضوع:** طراحی زیرساخت، High Availability، استقرار .NET، CI/CD، مانیتورینگ و Load Testing

## ۱. خلاصه اجرایی

هدف پروژه، طراحی و پیاده‌سازی زیرساختی با دسترس‌پذیری مناسب برای یک سرویس .NET بود که برای عملیات کاتالوگ محصولات و سبد خرید به Redis وابستگی دارد. برای اجرای برنامه از Docker Swarm، برای دسترس‌پذیری Redis از معماری Primary/Replica همراه Sentinel و برای لایه ورودی از دو Nginx استفاده شد.

زیرساخت شامل سه سرور با حداقل ۴ vCPU و ۸ GB RAM است. هر سه سرور Manager کلاستر Swarm هستند؛ اما فقط Server 2 و Server 3 برای اجرای Replicaهای برنامه استفاده می‌شوند. Server 1 در وضعیت `Drain` قرار دارد و میزبان Redis Primary و یکی از Nginxهاست.

ترافیک ورودی از طریق DNS Load Balancing آروان بین دو IP مربوط به Nginx توزیع می‌شود. سپس Nginxها درخواست‌ها را با الگوریتم Round Robin به دو Replica برنامه ارسال می‌کنند.

برای مانیتورینگ از Prometheus و Grafana، برای جمع‌آوری متریک‌ها از Node Exporter، cAdvisor، Redis Exporter و Nginx Exporter و برای جمع‌آوری لاگ از Alloy و Loki استفاده شد. فرایند CI/CD نیز با GitHub Actions و انتشار Docker Image در GHCR طراحی شد.
برای الرت هم میتونیم از alertmanager استفاده کنیم ولی چون در حال حاضر سرویسی مانند mattermost نداریم برای اتصال راه اندازی نشد.
در تست ۹۰۰ VU، حدود ۱.۶ میلیون درخواست با نرخ متوسط ۲٬۹۶۲.۳۳ درخواست در ثانیه ثبت شد. نرخ خطای HTTP برابر صفر و P95 کلی حدود ۱۲۸.۸۱ میلی‌ثانیه بود.

---

## ۲. نیازمندی‌ها و تصمیم‌های معماری

### ۲.۱. انتخاب سه Manager در Docker Swarm

در ابتدا امکان راه‌اندازی Swarm با یک Manager و یک یا دو Worker وجود داشت؛ اما در معماری تک‌Manager، خرابی همان نود می‌تواند مدیریت کلاستر و عملیات زمان‌بندی سرویس‌ها را مختل کند.

به همین دلیل سه Manager انتخاب شدند تا کلاستر از Quorum مبتنی بر Raft استفاده کند. در کلاستر سه‌Manager، برای حفظ Quorum حداقل دو Manager باید در دسترس باشند؛ بنابراین خرابی یک Manager قابل تحمل است، ولی از دست رفتن دو Manager باعث از دست رفتن Quorum خواهد شد.

### ۲.۲. انتخاب Redis Sentinel

از آنجا که Redis در عملیات سبد خرید و سفارش‌گیری اهمیت داشت، استفاده از یک Redis مستقل مناسب نبود. معماری انتخاب‌شده شامل این اجزاست:

- **Redis Primary/Master:** مقصد اصلی Write و همچنین قابل استفاده برای Read.
- **Redis Replica:** داده‌ها را از Primary دریافت می‌کند و در صورت نیاز می‌تواند مقصد Read باشد.
- **Sentinel:** وضعیت Redisها را پایش می‌کند و در صورت خرابی Primary، فرایند انتخاب Replica جدید و Failover را مدیریت می‌کند.

برای Sentinel نیز سه نمونه در نظر گرفته شد تا تصمیم‌گیری بر اساس Quorum انجام شود. مقدار واقعی Quorum باید از پیکربندی اجراشده استخراج شود؛ در یک چیدمان سه Sentinel معمولاً مقدار ۲ انتخاب می‌شود.

**نکته مهم:** Redis Replication به‌صورت پیش‌فرض asynchronous است؛ بنابراین Replica ممکن است اندکی از Primary عقب باشد. همچنین Sentinel خودِ Proxy نیست. کلاینت برنامه باید قابلیت کشف Primary جدید را داشته باشد یا از کتابخانه/لایه اتصالی استفاده کند که با Sentinel سازگار باشد.

### ۲.۳. منابع سرورها

| منبع | مقدار هر سرور |
|---|---:|
| CPU | 4 vCPU |
| RAM | 8 GB |
| شبکه | شبکه داخلی مشترک بین سه سرور |

ارتباطات داخلی Redis، Sentinel و Swarm از شبکه داخلی انجام می‌شوند.

---

## ۳. معماری نهایی سرورها

| سرور | Swarm | برنامه و ورودی | Redis |
|---|---|---|---|
| Server 1 | Manager، وضعیت Drain | Nginx | Redis Primary |
| Server 2 | Manager، قابل زمان‌بندی | Nginx و API Replica 1 | Redis Replica |
| Server 3 | Manager، قابل زمان‌بندی | API Replica 2 | Sentinel |

Server 1 در Swarm عضو Manager باقی می‌ماند، اما با `Drain` کردن آن، Swarm به‌صورت عادی Taskهای جدید را روی این نود زمان‌بندی نمی‌کند.

نمای کلی مسیر درخواست:

```text
Client
  |
  v
Arvan CDN / DNS Load Balancing
  |
  +-----------------------+
  |                       |
  v                       v
Nginx - Server 1       Nginx - Server 2
  |                       |
  +-----------+-----------+
              |
        Nginx Upstream
         Round Robin
              |
        +-----+-----+
        |           |
        v           v
    API Replica 1  API Replica 2
     Server 2       Server 3
        |           |
        +-----+-----+
              |
          Redis Primary
              |
        Redis Replica
              |
           Sentinel
        (monitor/failover)
```

این دیاگرام نمای منطقی معماری است؛ مسیر دقیق ارتباط برنامه با Redis به تنظیمات Redis Client و Connection String برنامه وابسته است.

---

## ۴. راه‌اندازی Redis و Sentinel با Ansible

برای نصب و پیکربندی Redis و Sentinel از Ansible استفاده شد تا تنظیمات به‌شکل تکرارپذیر روی سرورها اعمال شود.

### ۴.۱. پورت‌های ارتباطی

| سرویس | پورت | پروتکل | کاربرد |
|---|---:|---|---|
| Redis | 6379 | TCP | اتصال کلاینت، Read/Write و Replication |
| Redis Sentinel | 26379 | TCP | پایش، کشف Primary و مدیریت Failover |

ارتباط‌های لازم:

- برنامه به Redis روی TCP/6379 متصل می‌شود.
- Replica برای دریافت داده‌ها از Primary به TCP/6379 دسترسی دارد.
- Sentinelها برای پایش Redisها به TCP/6379 و برای ارتباط با یکدیگر به TCP/26379 نیاز دارند.
- بهتر است این پورت‌ها فقط برای IPهای داخلی و سرویس‌های مجاز باز باشند و در اینترنت عمومی منتشر نشوند.

### ۴.۲. رفتار Replication و Failover

در حالت عادی Writeها به Primary ارسال می‌شوند و داده‌ها به Replica منتقل می‌شوند. در صورت نیاز، برنامه می‌تواند Readهای مناسب را به Replica ارسال کند؛ اما باید احتمال تأخیر Replication و خواندن داده قدیمی‌تر را در نظر بگیرد.

Sentinelها وضعیت Primary را بررسی می‌کنند. در صورت تشخیص خرابی و تأیید شرایط Quorum، Replica مناسبی انتخاب و به Primary جدید ارتقا داده می‌شود. پس از Failover، کلاینت باید بتواند آدرس Primary جدید را کشف کند.

---

## ۵. راه‌اندازی Docker Swarm با Ansible

پس از آماده‌سازی Redis، کلاستر Docker Swarm با Ansible راه‌اندازی شد. هر سه سرور به‌عنوان Manager عضو شدند و Server 1 در وضعیت Drain قرار گرفت.

دستورات بررسی وضعیت:

```bash
docker node ls
docker node inspect <NODE_NAME> --format '{{ .Spec.Availability }}'
```

تغییر وضعیت نود:

```bash
docker node update --availability drain <NODE_NAME>
docker node update --availability active <NODE_NAME>
```

### ۵.۱. پورت‌های موردنیاز Swarm

| پورت | پروتکل | کاربرد |
|---:|---|---|
| 2377 | TCP | مدیریت Swarm و Join شدن نودها |
| 7946 | TCP/UDP | ارتباط و کشف نودها (Gossip) |
| 4789 | UDP | ترافیک Overlay Network مبتنی بر VXLAN |


---

## ۶. استقرار برنامه .NET و محدودیت منابع

برنامه .NET به‌صورت Container روی Swarm اجرا شد. تعداد Replicaهای سرویس دو عدد است و برنامه روی Server 2 و Server 3 اجرا می‌شود.

نام سرویس:

```text
shop_catalog-api
```

دستورات بررسی:

```bash
docker service ls
docker service ps shop_catalog-api
docker service inspect shop_catalog-api
docker stats
```

برای کنترل مصرف منابع، در بخش `deploy.resources` فایل Compose/Stack محدودیت زیر در نظر گرفته شد:

```yaml
services:
  api:
    deploy:
      replicas: 2
      resources:
        limits:
          cpus: "1.5"
          memory: 1G
        reservations:
          cpus: "0.5"
          memory: 512M
```

معنی تنظیمات:

- `replicas: 2`: دو نسخه از برنامه اجرا می‌شود.
- `limits.cpus: "1.5"`: هر Replica حداکثر معادل ۱.۵ هسته CPU مصرف می‌کند.
- `limits.memory: 1G`: سقف RAM هر Replica برابر ۱ گیگابایت است.
- `reservations.cpus: "0.5"`: برای زمان‌بندی، نیم هسته CPU به‌عنوان نیاز سرویس اعلام می‌شود.
- `reservations.memory: 512M`: مقدار RAM رزروشده برای هر Replica برابر ۵۱۲ مگابایت است.

Limit مصرف کانتینر را کنترل می‌کند، اما ظرفیت فیزیکی سرور را افزایش نمی‌دهد. اگر برنامه به CPU بیشتری نیاز داشته باشد، ممکن است Throttle شود و زمان پاسخ افزایش پیدا کند. Reservation نیز به معنی اختصاص انحصاری CPU یا RAM نیست.

---

## ۷. Nginx و Load Balancing

### ۷.۱. دو Nginx برای کاهش SPOF

برای جلوگیری از وابستگی لایه ورودی به یک Nginx، دو نمونه روی Server 1 و Server 2 راه‌اندازی شدند. کانفیگ این دو نمونه همسان نگه داشته شد.
با استفاده از lsync کانفیگ های nginx و ssl هر دو سرور سینک شده است و اسکریپتی قرار داده شده که بعد هر تغییر در سرور ثانویه در ابتدا دستور nginx -t و در صورت صحیح بود کانفیگ ها systemctl reload nginx اجرا شود.
هر دو Nginx به‌عنوان Reverse Proxy و Load Balancer عمل می‌کنند و دو سرور API را در Upstream قرار می‌دهند.

### ۷.۲. الگوریتم Round Robin

در Upstream، دو مقصد API تعریف شدند. الگوریتم پیش‌فرض Round Robin درخواست‌ها را به‌صورت چرخشی بین مقصدها توزیع می‌کند.

نمونه مفهومی:

```nginx
upstream shop_catalog_backend {
    server <SERVER_2_PRIVATE_IP>:<API_PORT>;
    server <SERVER_3_PRIVATE_IP>:<API_PORT>;
}

server {
    listen 80;
    server_name asa.zayb.ir;

    location / {
        proxy_pass http://shop_catalog_backend;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

این نمونه صرفاً ساختار Upstream را نشان می‌دهد؛ IPها، پورت برنامه و تنظیمات TLS باید با کانفیگ واقعی جایگزین شوند.

### ۷.۳. توزیع ترافیک بین Nginxها با آروان

دامنه `asa.zayb.ir` برای سرویس در نظر گرفته شد. دو IP عمومی مربوط به سرورهای Nginx به DNS/CDN آروان اضافه شدند و وزن هرکدام ۵۰ قرار گرفت. همچنین قابلیت حذف IP معیوب فعال شد.

برای بررسی پاسخ DNS از دستور زیر استفاده شد:

```bash
for i in {1..20}; do
    dig +short A asa.zayb.ir
done
```

در خروجی نمونه، دو IP زیر به‌صورت متناوب مشاهده شدند:

```text
94.184.24.25
94.184.24.74
```

این نتیجه نشان می‌دهد هر دو IP در پاسخ‌های DNS مشاهده شده‌اند و با وزن ۵۰/۵۰ سازگار است. با این حال `dig` به‌تنهایی توزیع واقعی ترافیک کاربران را اثبات نمی‌کند؛ Cache شدن DNS و رفتار Resolverها می‌تواند روی توزیع اتصال‌ها اثر بگذارد. برای سنجش ترافیک واقعی باید تعداد درخواست‌های ثبت‌شده در لاگ هر دو Nginx مقایسه شود.


### ۷.۴. معماری جایگزین: HAProxy، Keepalived و VIP به‌صورت Active/Passive

به‌جای استفاده از DNS Load Balancing آروان برای توزیع درخواست‌ها بین دو IP، می‌شد از یک معماری Active/Passive مبتنی بر HAProxy و Keepalived استفاده کرد.

در این مدل:

- روی هر دو سرور، HAProxy نصب و با تنظیمات یکسان پیکربندی می‌شود.
- Keepalived با استفاده از VRRP وضعیت نودها را مدیریت می‌کند.
- یک آدرس مجازی یا VIP به‌عنوان IP ورودی سرویس تعریف می‌شود.
- در حالت عادی، VIP روی نود Active قرار می‌گیرد و HAProxy همان نود درخواست‌ها را دریافت و به APIها هدایت می‌کند.
- نود Passive وضعیت نود Active و سرویس HAProxy را پایش می‌کند.
- در صورت خرابی نود Active یا از دسترس خارج شدن سرویس مورد پایش، VIP به نود دوم منتقل می‌شود و نود دوم درخواست‌ها را هندل می‌کند.

نمای ساده این معماری:

```text
                    Client
                       |
                       v
                  Public VIP
                       |
             +---------+---------+
             |                   |
             v                   v
       Nginx/HAProxy         Nginx/HAProxy
       Server 1              Server 2
       ACTIVE                PASSIVE
       VIP owner             Standby
             |                   |
             +---------+---------+
                       |
                       v
                API Server 2 / 3
```

**تفاوت این مدل با روش اجراشده:** در روش آروان، دو IP در DNS با وزن ۵۰/۵۰ منتشر شدند و هر دو Nginx می‌توانند هم‌زمان ترافیک دریافت کنند. در روش HAProxy و Keepalived، یک VIP وجود دارد و در هر لحظه معمولاً فقط یک نود مالک VIP و Active است؛ بنابراین معماری از نوع Active/Passive خواهد بود.



---

## ۸. مانیتورینگ و لاگینگ

### ۸.۱. Prometheus و Grafana

برای مانیتورینگ زیرساخت از Prometheus و Grafana استفاده شد.

| Exporter | متریک‌ها |
|---|---|
| Node Exporter | CPU، RAM، Disk، Network و وضعیت Host |
| cAdvisor | مصرف منابع Containerها |
| Redis Exporter | وضعیت و عملکرد Redis |
| Nginx Exporter | آمار و وضعیت Nginx |

Prometheus متریک‌ها را از Exporterها جمع‌آوری می‌کند و Grafana برای ساخت Dashboard و تحلیل روندها استفاده می‌شود.

### ۸.۲. Alloy و Loki

برای لاگ برنامه، Alloy روی سرورهای مربوطه اجرا شد و لاگ‌های Container را جمع‌آوری کرد. سپس لاگ‌ها به Loki ارسال شدند و در Grafana قابل جست‌وجو و مشاهده شدند.

به این ترتیب، هنگام افزایش Latency یا بروز خطا می‌توان متریک‌های CPU، RAM و سرویس‌ها را در کنار لاگ برنامه بررسی کرد.

---

## ۹. CI/CD با GitHub Actions

برای خودکارسازی Build و انتشار نسخه برنامه از GitHub Actions استفاده شد.

### ۹.۱. Runner چه کاری انجام می‌دهد؟

Runner محیط اجرای Jobهای Workflow است. پس از رخ دادن رویدادی مانند Push یا Pull Request، Runner مراحل تعریف‌شده را اجرا می‌کند:

1. دریافت سورس کد با Checkout؛
2. نصب نسخه موردنیاز .NET SDK؛
3. Restore وابستگی‌ها؛
4. Build برنامه؛
5. اجرای Testها؛
6. ساخت Docker Image؛
7. Login به Container Registry؛
8. Push کردن Image به Registry.

Runner می‌تواند GitHub-hosted باشد یا به‌صورت Self-hosted روی ماشین متعلق به پروژه نصب شود. نوع Runner باید با Workflow واقعی پروژه تطبیق داده شود.
برای اجرای workflow مربوط به ci.yml نیاز هست tag زده بشود تا workflow اجرا شود و این مورد براساس سیاست تیم تعیین می شود.
### ۹.۲. Build و Test

نمونه مفهومی Workflow:

```yaml
name: CI

on:
  push:
    branches: [main]
  pull_request:

jobs:
  build-test:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout
        uses: actions/checkout@v4

      - name: Setup .NET
        uses: actions/setup-dotnet@v4
        with:
          dotnet-version: 10.0.100

      - name: Restore
        run: dotnet restore Shop.Catalog.slnx

      - name: Build
        run: dotnet build Shop.Catalog.slnx --configuration Release --no-restore

      - name: Test
        run: dotnet test Shop.Catalog.slnx --configuration Release --no-build
```

در این فرایند، اگر Restore، Build یا Test ناموفق باشد، مراحل بعدی نباید به‌عنوان انتشار موفق تلقی شوند.

### ۹.۳. انتشار Image در GHCR

پس از موفقیت تست‌ها، Docker Image ساخته و در GitHub Container Registry منتشر می‌شود.

نمونه مفهومی:

```yaml
  publish-image:
    needs: build-test
    runs-on: ubuntu-latest
    permissions:
      contents: read
      packages: write
    steps:
      - name: Checkout
        uses: actions/checkout@v4

      - name: Login to GHCR
        uses: docker/login-action@v3
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}

      - name: Build and Push
        uses: docker/build-push-action@v6
        with:
          context: .
          push: true
          tags: |
            ghcr.io/${{ github.repository }}:${{ github.sha }}
            ghcr.io/${{ github.repository }}:latest
```

`GITHUB_TOKEN` برای احراز هویت Workflow استفاده می‌شود و Permission برابر `packages: write` اجازه Push به GHCR را فراهم می‌کند. Tag مبتنی بر Commit SHA امکان شناسایی دقیق نسخه و Rollback را بهتر از اتکا به `latest` فراهم می‌کند.

### ۹.۴. Deploy روی Swarm

پس از انتشار Image، مرحله Deploy باید نسخه جدید را روی Swarm اعمال کند که به صورت workflow مجزا هست که به صورت manual اجرا باید بشود. الگوی هم این است که Runner با SSH به یکی از Managerها متصل شود و Image جدید را Pull کرده و Service یا Stack را به‌روزرسانی کند.
برای این که فایل yml روی همه سرور ها سینک باشد میشد از nfs استفاده کرد ولی چون تک فایل بود ترجیح دادم از همان lsync استفاده کنم.

نمونه مفهومی:

```bash
docker login ghcr.io
docker pull ghcr.io/<OWNER>/<IMAGE>:<COMMIT_SHA>

docker service update \
  --image ghcr.io/<OWNER>/<IMAGE>:<COMMIT_SHA> \
  shop_catalog-api
```

یا در صورت استفاده از Stack:

```bash
docker stack deploy -c docker-compose.yml shop_catalog
```

اطلاعات SSH و Registry باید در GitHub Secrets نگهداری شوند. Manager نیز باید امکان دسترسی به Registry و Pull کردن Image را داشته باشد.


---

## ۱۰. طراحی و اجرای Load Test با k6

پس از راه‌اندازی سرویس، برای ارزیابی ظرفیت و رفتار برنامه در بار هم‌زمان از k6 استفاده شد.

### ۱۰.۱. Routeهای تست‌شده

سناریوی Mixed عملیات اصلی زیر را پوشش می‌داد:

| عملیات | Route/کاربرد |
|---|---|
| GET Product | `GET /api/products/{id}` |
| GET Cart | `GET /api/carts/{userId}` |
| PUT Cart Item | افزودن یا به‌روزرسانی آیتم سبد خرید |
| DELETE Cart Item | حذف آیتم از سبد خرید |

ترکیب تقریبی درخواست‌ها:

| عملیات | سهم |
|---|---:|
| GET Product | 60% |
| GET Cart | 20% |
| PUT Cart Item | 15% |
| DELETE Cart Item | 5% |

شناسه محصولات در بازه ۱ تا ۱۰٬۰۰۰ انتخاب شدند. عملیات سبد خرید نیز با شناسه‌های کاربری انجام شد.

### ۱۰.۲. مشکل تست روی سیستم اولیه

تست‌های اولیه با VU پایین روی سیستم شخصی اجرا شدند و مشکل خاصی مشاهده نشد. اما از حدود ۵۰۰ VU به بعد، بخشی از درخواست‌ها Fail می‌شدند.

در همان زمان، مصرف منابع سرور متناسب با خطاها افزایش قابل‌توجهی نداشت. وضعیت Container برنامه با `docker stats` و وضعیت Redis نیز بررسی شد و در نمونه‌های مشاهده‌شده مصرف Redis بالا نبود.

بنابراین احتمال داده شد که ماشین تولیدکننده بار یا مسیر شبکه تست، خود به یکی از محدودیت‌ها تبدیل شده باشد.

### ۱۰.۳. انتقال Load Generator

برای جدا کردن منابع تولید بار از زیرساخت اصلی، یک سرور مجزا با منابع زیر برای اجرای k6 در نظر گرفته شد:

| منبع | مقدار |
|---|---:|
| CPU | 2 Core |
| RAM | 4 GB |

این سرور در شبکه داخلی سرورهای اصلی قرار نداشت. پس از انتقال اجرای k6 به این ماشین، مشکل Fail شدن درخواست‌ها در بارهای قبلی برطرف شد. این مشاهده نشان می‌دهد محیط قبلی اجرای تست می‌توانسته محدودکننده باشد؛ اما برای اثبات قطعی علت باید CPU، شبکه، DNS و مسیر دسترسی هر دو محیط اندازه‌گیری شوند.

### ۱۰.۴. افزایش بار و مشاهده فشار CPU

از حدود ۸۰۰ VU به بعد، افزایش Load روی Server 2 مشاهده شد. در بعضی نمونه‌ها Load حدود ۱۰۲٪ و مصرف CPU کانتینر برنامه حدود ۹۰ تا ۱۰۲ درصد گزارش شد.

در این مرحله مصرف CPU، RAM و Disk I/O سرورها، مصرف Containerها و وضعیت Redis بررسی شد. Redis در نمونه‌های مشاهده‌شده فشار منابع بالایی نداشت.

Server 2 هم‌زمان میزبان این سرویس‌ها بود:

- Nginx؛
- Redis Replica؛
- API Replica 1؛
- سرویس‌های مانیتورینگ مانند Alloy و cAdvisor.

بنابراین رقابت میان Processها برای استفاده از CPU می‌تواند یکی از عوامل محدودکننده روی این سرور باشد. برای اثبات سهم هر Process باید نمونه‌برداری هم‌زمان با `pidstat`، `mpstat` و متریک‌های Container انجام شود.

---

## ۱۱. ابزارهای تحلیل منابع

### ۱۱.۱. Docker Stats

```bash
docker stats
```

مصرف CPU، RAM، Network I/O، Block I/O و تعداد Processهای هر کانتینر را نشان می‌دهد. سرویس‌هایی که مستقیم روی Host اجرا می‌شوند، مانند Redis یا Nginx، در خروجی Docker Stats دیده نمی‌شوند.

در Docker، CPU نزدیک ۱۰۰٪ تقریباً معادل استفاده از یک هسته CPU است؛ بنابراین روی سرور ۴ هسته‌ای به معنی مصرف ۱۰۰٪ کل CPU سرور نیست.

### ۱۱.۲. PIDSTAT

```bash
pidstat -u -p ALL 1
pidstat -d -p ALL 1
```

دستور اول مصرف CPU هر Process و دستور دوم آمار I/O هر Process را نمایش می‌دهد. با آن می‌توان سهم Processهایی مانند `dotnet`، `nginx`، `redis-server`، `dockerd` و سرویس‌های مانیتورینگ را بررسی کرد.

### ۱۱.۳. VMSTAT

```bash
vmstat 1
```

ستون‌های مهم:

| ستون | معنی |
|---|---|
| `r` | تعداد Taskهای آماده اجرا یا در حال اجرا |
| `b` | تعداد Taskهای Block شده |
| `swpd` | مقدار Swap استفاده‌شده |
| `si` / `so` | نرخ ورود و خروج داده به Swap |
| `us` | CPU در فضای User |
| `sy` | CPU در فضای Kernel |
| `id` | درصد Idle بودن CPU |
| `wa` | زمان انتظار CPU برای تکمیل I/O |

مقدار بالای `r` در یک نمونه به‌تنهایی اثبات‌کننده اشباع CPU نیست و باید در کنار تعداد هسته‌ها و مقادیر `us`، `sy` و `id` در طول زمان تحلیل شود.

### ۱۱.۴. IOSTAT

```bash
iostat -xz 1
```

ستون‌های مهم:

- `r/s` و `w/s`: تعداد عملیات خواندن و نوشتن در ثانیه؛
- `r_await` و `w_await`: میانگین زمان انتظار عملیات خواندن و نوشتن؛
- `aqu-sz`: میانگین طول صف I/O؛
- `%util`: درصد زمانی که دستگاه درگیر پردازش I/O بوده است.

در نمونه‌های بررسی‌شده، `iowait` پایین و `%util` دیسک بسیار کم بود؛ بنابراین در همان بازه‌ها شواهدی از گلوگاه جدی Disk I/O مشاهده نشد.

### ۱۱.۵. MPSTAT

```bash
mpstat -P ALL 1
```

مصرف CPU را به تفکیک هسته نشان می‌دهد و مشخص می‌کند بار روی یک هسته متمرکز شده یا بین هسته‌ها توزیع شده است.

### ۱۱.۶. CPU Throttling

برای بررسی محدود شدن CPU کانتینر در cgroup v2:

```bash
docker exec <CONTAINER_ID> cat /sys/fs/cgroup/cpu.stat
```

فیلدهای مهم `nr_periods`، `nr_throttled` و `throttled_usec` هستند. بهتر است دو خروجی با فاصله مثلاً ۱۰ ثانیه گرفته و اختلاف شمارنده‌ها مقایسه شود. افزایش شمارنده‌های Throttling می‌تواند نشان دهد کانتینر به سقف CPU تعریف‌شده رسیده است.

---

## ۱۲. نتایج تست ۹۰۰ VU

خروجی اصلی تست:

```text
checks_total.......: 1600140 2962.328939/s
checks_succeeded...: 100.00%
checks_failed......: 0.00%

http_req_duration:
avg=30.57ms
min=13.47µs
med=13.69ms
max=454.81ms
p(90)=67.86ms
p(95)=128.81ms

http_req_failed:
rate=0.00%

http_reqs:
1600140 2962.328939/s

iterations:
1600140

iteration_duration:
avg=236.06ms
med=217.77ms
p(95)=344.37ms

vus:
max=900
```

### ۱۲.۱. شاخص‌های اصلی

| شاخص | نتیجه |
|---|---:|
| حداکثر VU | 900 |
| مدت اجرای سناریو | 9 دقیقه |
| تعداد HTTP Request | 1,600,140 |
| نرخ متوسط درخواست | 2,962.33 RPS |
| میانگین زمان پاسخ | 30.57 ms |
| Median | 13.69 ms |
| P90 | 67.86 ms |
| P95 | 128.81 ms |
| بیشترین زمان پاسخ | 454.81 ms |
| نرخ خطای HTTP | 0% |
| تعداد Iteration | 1,600,140 |

در این اجرا، k6 حدود ۱.۶ میلیون درخواست ثبت کرد و نرخ متوسط درخواست‌ها حدود ۲٬۹۶۲ درخواست در ثانیه بود. هیچ درخواست HTTP ناموفقی گزارش نشد. P95 برابر ۱۲۸.۸۱ میلی‌ثانیه بود؛ یعنی ۹۵ درصد درخواست‌ها در زمانی کمتر یا مساوی این مقدار پاسخ گرفتند.

### ۱۲.۲. زمان پاسخ Endpointها

| Endpoint | Average | Median | P95 | P99 |
|---|---:|---:|---:|---:|
| Delete Cart | 28.13 ms | 12.19 ms | 126.84 ms | 217.12 ms |
| Get Cart | 28.22 ms | 12.03 ms | 127.50 ms | 220.63 ms |
| Get Product | 32.16 ms | 14.75 ms | 130.36 ms | 225.17 ms |
| Put Cart Item | 28.18 ms | 12.88 ms | 125.01 ms | 218.28 ms |

زمان پاسخ Endpointها به یکدیگر نزدیک بود. `Get Product` کمی میانگین و P95 بالاتری داشت، اما اختلاف مشاهده‌شده زیاد نبود.

### ۱۲.۳. معنی شاخص‌های Latency

- **Average:** میانگین زمان پاسخ تمام درخواست‌ها.
- **Median:** نقطه میانی زمان پاسخ؛ نیمی از درخواست‌ها سریع‌تر یا برابر با این مقدار بوده‌اند.
- **P90:** ۹۰ درصد درخواست‌ها در این زمان یا کمتر پاسخ گرفته‌اند.
- **P95:** ۹۵ درصد درخواست‌ها در این زمان یا کمتر پاسخ گرفته‌اند.
- **P99:** ۹۹ درصد درخواست‌ها در این زمان یا کمتر پاسخ گرفته‌اند.
- **Max:** بیشترین زمان پاسخ مشاهده‌شده.

P95 و P99 معمولاً برای بررسی درخواست‌های کند و تجربه کاربران از Average به‌تنهایی اطلاعات مفیدتری می‌دهند.

### ۱۲.۴. تفاوت Request، Check و Iteration

- `http_reqs`: تعداد درخواست‌های HTTP ارسال‌شده.
- `checks`: تعداد Assertionها یا بررسی‌های موفق/ناموفق تعریف‌شده در سناریو.
- `iterations`: تعداد دفعات اجرای کامل تابع سناریو توسط VUها.

در این تست، این سه شمارنده برابر گزارش شده‌اند؛ اما این برابری در همه سناریوها الزامی نیست. همچنین `iteration_duration` مدت اجرای کل یک دور سناریو است و با زمان پاسخ یک درخواست HTTP تفاوت دارد.

---

## ۱۳. تحلیل اولیه گلوگاه‌ها

بر اساس مشاهدات تست‌ها:

1. در بارهای پایین‌تر مشکل خاصی مشاهده نشد.
2. از حدود ۵۰۰ VU در اجرای اولیه روی سیستم شخصی، درخواست‌های ناموفق مشاهده شد.
3. پس از انتقال Load Generator به سرور مجزا با ۲ Core و ۴ GB RAM، مشکل تست در بارهای قبلی برطرف شد.
4. از حدود ۸۰۰ VU به بعد، فشار CPU روی Server 2 افزایش پیدا کرد.
5. مصرف CPU کانتینر برنامه در بعضی نمونه‌ها به حدود ۹۰ تا ۱۰۲ درصد رسید.
6. Redis در نمونه‌های اندازه‌گیری‌شده فشار منابع بالایی نشان نداد.
7. هم‌مکانی Nginx، Redis Replica و API روی Server 2 می‌تواند رقابت CPU را تشدید کند.


### ۱۳.۱. اثر Resource Limit

Resource limit مصرف هر Replica را کنترل می‌کند و از مصرف نامحدود منابع جلوگیری می‌کند. در مقابل، اگر برنامه به CPU بیشتری نیاز داشته باشد، ممکن است Throttle شود و Latency افزایش یابد.


---

## ۱۴. پیشنهادهای ادامه کار

### ۱۴.۱. تفکیک نقش سرویس‌ها

با توجه به هم‌مکانی چند سرویس روی Server 2، در صورت امکان نقش‌ها و منابع باید طوری بازطراحی شوند که Nginx، Redis Replica و API رقابت کمتری بر سر CPU داشته باشند.


در زمان Load Test این شاخص‌ها به‌صورت هم‌زمان ثبت شوند:

- مصرف CPU هر Process با `pidstat`؛
- CPU به تفکیک هسته با `mpstat`؛
- I/O دیسک با `iostat`؛
- CPU Throttling کانتینرها؛
- تعداد اتصال‌ها و نرخ درخواست Nginx؛
- Ops/sec، Connected Clients، Replication Lag و Memory در Redis؛
- RPS، P95، P99 و Error Rate در k6.




---
تست Failover در Redis Sentinel با Ansible

هدف

بررسی عملکرد Redis Sentinel هنگام از دسترس خارج شدن Redis Primary و اطمینان از اینکه یکی از Replicaها به‌عنوان Primary جدید انتخاب می‌شود.


۱. بررسی وضعیت اولیه

ابتدا از طریق Sentinel، آدرس Master فعلی را دریافت کنید:

export SENTINEL_PASSWORD='YourSentinelPassword'

REDISCLI_AUTH="$SENTINEL_PASSWORD" redis-cli \
  -h <SENTINEL_IP> -p 26379 \
  SENTINEL get-master-addr-by-name <MASTER_NAME>

وضعیت Master و Replicaها را بررسی کنید:

REDISCLI_AUTH="$SENTINEL_PASSWORD" redis-cli -h <SENTINEL_IP> -p 26379 \
  SENTINEL master <MASTER_NAME>

REDISCLI_AUTH="$SENTINEL_PASSWORD" redis-cli -h <SENTINEL_IP> -p 26379 \
  SENTINEL replicas <MASTER_NAME>

۲. متوقف کردن Redis Primary با Ansible

پس از اطمینان از اینکه گروه Inventory فقط شامل سرور Primary فعلی است، سرویس Redis را متوقف کنید:

ansible redis_master -i inventory.ini \
  -b -k -K \
  -m ansible.builtin.service \
  -a "name=redis-server state=stopped"



۳. بررسی انجام Failover

پس از توقف Primary، برای تشخیص خرابی و انجام Failover توسط Sentinel فرصت دهید. سپس آدرس Master جدید را دریافت کنید:

REDISCLI_AUTH="$SENTINEL_PASSWORD" redis-cli \
  -h <SENTINEL_IP> -p 26379 \
  SENTINEL get-master-addr-by-name mymaster

وضعیت Sentinel را دوباره بررسی کنید:

REDISCLI_AUTH="$SENTINEL_PASSWORD" redis-cli \
  -h <SENTINEL_IP> -p 26379 \
  SENTINEL master mymaster

REDISCLI_AUTH="$SENTINEL_PASSWORD" redis-cli \
  -h <SENTINEL_IP> -p 26379 \
  SENTINEL replicas mymaster

برای تأیید نقش Redis جدید:

REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli \
  -h <NEW_MASTER_IP> -p 6379 \
  INFO replication

انتظار می‌رود مقدار role برابر master باشد.

۴. معیار موفقیت تست

تست زمانی موفق است که:

Primary قبلی از دسترس خارج شده باشد.
Sentinelها خرابی Primary قبلی را تشخیص داده باشند.
Failover با موفقیت انجام شده باشد.
یکی از Replicaها به نقش master ارتقا یافته باشد.
دستور SENTINEL get-master-addr-by-name آدرس Primary جدید را برگرداند.
اتصال و عملیات کنترل‌شده Read/Write از طریق برنامه یا Redis Client پس از Failover موفق باشد.


۵. راه‌اندازی مجدد Redis قبلی

پس از ثبت نتیجه تست، Redis روی سرور Primary قبلی را دوباره راه‌اندازی کنید:

ansible <REDIS_MASTER_GROUP> -i <INVENTORY_FILE> \
  -b -m ansible.builtin.service \
  -a "name=redis-server state=started"

توجه: Redis قبلی لزوماً دوباره Primary نمی‌شود. نقش آن را از خروجی INFO replication و وضعیت Sentinel بررسی کنید. در حالت معمول انتظار می‌رود به‌عنوان Replica به Primary فعلی متصل شود؛ این موضوع باید از وضعیت واقعی تأیید شود.

