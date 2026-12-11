Redis HA Ansible — README

راهنمای اجرای Playbookهای پروژه از ریشه مخزن (جایی که ansible.cfg قرار دارد).

Inventory و Vault

Inventory محیط Production:
inventory/production/hosts.yml

اگر متغیرهای حساس با Ansible Vault رمزگذاری شده‌اند، از --ask-vault-pass برای وارد کردن رمز Vault استفاده کنید. این رمز با رمز SSH و رمز sudo متفاوت است.

دستورات

1. نمایش سرورهای تعریف‌شده در Inventory

ansible all -i inventory/production/hosts.yml --list-hosts

کاربرد: نمایش Hostهایی که از Inventory انتخاب می‌شوند؛ هیچ تغییری روی سرورها ایجاد نمی‌کند.

2. تست اتصال Ansible

ansible all -i inventory/production/hosts.yml -m ping

کاربرد: بررسی اتصال SSH و توانایی اجرای ماژول Ansible روی Hostها. این دستور Ping شبکه (ICMP) نیست.

3. بررسی Vault

ansible-playbook -i inventory/production/hosts.yml \
  playbooks/check-vault.yml --ask-vault-pass

کاربرد: اجرای Playbook بررسی Vault. جزئیات دقیق بررسی‌ها به محتوای فایل بستگی دارد.

4. اجرای Precheck

ansible-playbook -i inventory/production/hosts.yml \
  playbooks/precheck.yml --ask-vault-pass

کاربرد: اجرای بررسی‌های اولیه‌ای که در precheck.yml تعریف شده‌اند. خروجی را پیش از اجرای تغییرات بررسی کنید.

5. نصب و پیکربندی Redis / Sentinel / Replication

ansible-playbook -i inventory/production/hosts.yml \
  playbooks/redis.yml --ask-vault-pass

کاربرد: Playbook اصلی برای اعمال Role مربوط به Redis است. با توجه به ساختار Role، فایل‌های Task و Template برای نصب و پیکربندی Redis و Sentinel در نظر گرفته شده‌اند. دامنه دقیق عملیات و Hostهای هدف را باید از محتوای redis.yml و Taskهای Role تأیید کرد.

برای بررسی Syntax:

ansible-playbook -i inventory/production/hosts.yml \
  playbooks/redis.yml --syntax-check

برای دیدن Hostهای هدف:

ansible-playbook -i inventory/production/hosts.yml \
  playbooks/redis.yml --list-hosts

اجرای آزمایشی (فقط برای Taskهایی که Check Mode را پشتیبانی می‌کنند):

ansible-playbook -i inventory/production/hosts.yml \
  playbooks/redis.yml --check --diff --ask-vault-pass

6. بررسی وضعیت Redis

ansible-playbook -i inventory/production/hosts.yml \
  playbooks/check-redis.yml --ask-vault-pass

کاربرد: اجرای Playbook بررسی Redis. اینکه دقیقاً وضعیت سرویس، نقش Primary/Replica، Replication یا Sentinel را بررسی می‌کند باید از محتوای فایل تأیید شود.

7. اصلاح احراز هویت Replication

ansible-playbook -i inventory/production/hosts.yml \
  playbooks/fix-replication-auth.yml --ask-vault-pass

کاربرد: اجرای Playbook مخصوص اصلاح احراز هویت Replication. فقط در صورت نیاز و پس از بررسی Taskها، Hostهای هدف و متغیرهای Vault اجرا شود؛ مرحله اجباری هر بار Deploy نیست.

ترتیب پیشنهادی اجرا

این ترتیب بر اساس نام فایل‌ها پیشنهاد شده و باید با وابستگی‌های واقعی Playbookها تطبیق داده شود:

# 1. مشاهده Hostهای Inventory
ansible all -i inventory/production/hosts.yml --list-hosts

# 2. تست اتصال
ansible all -i inventory/production/hosts.yml -m ping

# 3. بررسی Vault
ansible-playbook -i inventory/production/hosts.yml \
  playbooks/check-vault.yml --ask-vault-pass

# 4. Precheck
ansible-playbook -i inventory/production/hosts.yml \
  playbooks/precheck.yml --ask-vault-pass

# 5. نصب و پیکربندی Redis HA
ansible-playbook -i inventory/production/hosts.yml \
  playbooks/redis.yml --ask-vault-pass

# 6. بررسی Redis
ansible-playbook -i inventory/production/hosts.yml \
  playbooks/check-redis.yml --ask-vault-pass

گزینه‌های پرکاربرد

گزینه	کاربرد
-i	تعیین فایل Inventory
-m ping	تست اتصال Ansible به Hostها
-b	اجرای Task با privilege escalation، معمولاً sudo
-K	درخواست رمز sudo/become
-k	درخواست رمز SSH
--ask-vault-pass	درخواست رمز Ansible Vault
--list-hosts	نمایش Hostهای انتخاب‌شده
--syntax-check	بررسی Syntax Playbook
--check	اجرای آزمایشی برای Taskهای پشتیبانی‌کننده
--diff	نمایش تفاوت فایل‌ها در ماژول‌های پشتیبانی‌کننده
	رمز SSH با -k، رمز sudo با -K و رمز Vault با --ask-vault-pass دریافت می‌شود؛ این رمزها را با هم اشتباه نگیرید.

نکات ایمنی Production

قبل از Playbook تغییردهنده، Hostهای هدف را با --list-hosts بررسی کنید.
خروجی Precheck را پیش از نصب یا تغییرات بررسی کنید.
رمزها را داخل دستور، فایل عادی یا Git قرار ندهید.
پیش از اجرای fix-replication-auth.yml، Taskهای آن را مرور کنید.
قبل و بعد از تغییر توپولوژی، وضعیت Primary، Replica و Sentinel را ثبت کنید.
تست Failover را فقط در بازه نگهداری و پس از اطمینان از سلامت Replicaها اجرا کنید.

محدودیت این README

این راهنما بر اساس ساختار پوشه‌ها و نام فایل‌هایی که ارائه شده تهیه شده است. چون محتوای Playbookها و Taskها بررسی نشده، توضیح عملکرد آن‌ها در حد نقش مورد انتظار از نام فایل است. برای مستند قطعی باید playbooks/*.yml، roles/redis/tasks/*.yml و ansible.cfg نیز بررسی شوند.
