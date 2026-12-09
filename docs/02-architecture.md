# 02 — معمارية النظام

**المصدر:** PART 3، PART 8، PART 26، PART 29، PART 32، PART 34.
**المستندات المرتبطة:** العزل الأمني بالتفصيل في `04-security.md`، تصميم الجداول في `03-database.md`، عقود الـAPI في `07-api.md`.

---

## 1. المبادئ اللي المعمارية اتبنت عليها

خمسة مبادئ، وكل قرار في المستند ده بيرجع لواحد منهم. لو حصل خلاف على تفصيلة، المبدأ بيحكم.

1. **الحدود قبل السرعة.** كل وحدة (Module) لها حدود واضحة وواجهة عامة صغيرة. الوحدة ما تنادي جواها وحدة تانية غير من خلال خدمتها المعلنة، وممنوع استعلام جدول وحدة من جوه وحدة تانية.
2. **العزل في الطبقة اللي ما يصحّش تتخطى.** التحقق من الشركة مش حاجة كل مطوّر يفتكر يعملها؛ هو مفروض على مستوى الـRepository والـPrisma Client، والـService ما يقدرش يقرا صف شركة تانية حتى لو حاول.
3. **منطق الأعمال في مكان واحد.** كل قاعدة عمل (حساب SLA، حدود الخطة، انتقال الحالة) لها ملف واحد بس في الـBackend. الواجهة بتعرض، ما تقررش.
4. **كل عملية مهمة لها أثر.** تغيير حالة، تعيين، صلاحية، اشتراك: كلها بتمر من نقطة واحدة بتكتب الـAudit + الإشعار + حدث الـSocket. مش كل مطوّر بيكتب الثلاثة بإيده.
5. **الاعتماديات الخارجية خلف واجهات.** البريد، التخزين، الدفع، الفحص: كلها `Provider` بواجهة. المحلي بيشتغل من غير أي حساب مدفوع، والتبديل لخدمة حقيقية تغيير تنفيذ مش تغيير كود.

---

## 2. مخطط النظام (System Context)

```mermaid
graph TB
    subgraph Actors["المستخدمون"]
        SA["Platform Super Admin"]
        OW["Owner / Admin / Manager"]
        AG["Support Agent"]
        CU["Customer (Portal)"]
        GU["زائر (الموقع العام)"]
    end

    subgraph FE["apps/web — React + Vite"]
        PUB["الموقع العام<br/>Landing / Pricing / Legal"]
        APP["تطبيق الشركة<br/>/app"]
        PORTAL["بوابة العميل<br/>/portal"]
        PLAT["لوحة المنصة<br/>/admin-platform"]
    end

    subgraph BE["apps/api — NestJS"]
        REST["REST /api/v1"]
        WS["Socket.IO Gateway"]
        JOBS["BullMQ Workers"]
    end

    DB[("PostgreSQL 16<br/>44+ جدول")]
    RD[("Redis<br/>Cache + Queues + PubSub")]
    S3[("S3-Compatible Storage<br/>أو قرص محلي")]
    MAIL["SMTP Provider"]
    PAY["Payment Provider<br/>(محاكاة الآن)"]

    SA --> PLAT
    OW --> APP
    AG --> APP
    CU --> PORTAL
    GU --> PUB

    PUB --> REST
    APP --> REST
    PORTAL --> REST
    PLAT --> REST
    APP <--> WS
    PORTAL <--> WS

    REST --> DB
    REST --> RD
    JOBS --> DB
    JOBS --> RD
    JOBS --> MAIL
    REST --> S3
    WS --> RD
    REST -.webhook.-> PAY
```

**القراءة:** كل الكتابة والقراءة بتمر من الـAPI. الواجهة ما تعرفش قاعدة البيانات ولا الـRedis. الـSocket.IO بيمر من نفس طبقة المصادقة والصلاحيات، مش باب خلفي.

---

## 3. مخطط النشر (Deployment)

```mermaid
graph LR
    subgraph Host["Docker Compose (تطوير ونشر)"]
        WEB["web<br/>nginx + Vite build<br/>:3000"]
        API["api<br/>node dist/main.js<br/>:4000"]
        WK["worker<br/>نفس صورة api<br/>بأمر BullMQ"]
        PG[("postgres:16<br/>:5432<br/>volume")]
        RDS[("redis:7<br/>:6379")]
        MIG["migrate<br/>job يعمل مرة واحدة<br/>prisma migrate deploy"]
    end
    WEB --> API
    API --> PG
    API --> RDS
    WK --> PG
    WK --> RDS
    MIG --> PG
```

**قرار جوهري:** الـAPI والـWorker نفس الصورة ونفس الكود، والفرق أمر التشغيل بس. السبب: منطق الأعمال واحد، ومفيش نسختين تتفرقا مع الوقت. الـWorker بيشغّل نفس الـModules بس بدون HTTP.

**الـMigrate كخدمة منفصلة (`migrate`)** مش جزء من تشغيل الـAPI. السبب مذكور صريح في PART 32: ممنوع تشغيل Migrations عند بدء عدة نسخ متزامنة. في Compose بتتنفذ مرة واحدة قبل `api`، وفي الإنتاج بتبقى خطوة CI قبل النشر.

---

## 4. بنية المستودع (Monorepo)

```
nexadesk/
  apps/
    web/            React + TypeScript + Vite
    api/            NestJS + Prisma
  packages/
    shared/         أنواع وDTOs وعقود API مشتركة (مصدر واحد للحقيقة)
    config/         إعدادات TypeScript / ESLint / Tailwind المشتركة
  docs/             مستندات المشروع (اللي بتقراه دلوقتي بيكبر هنا)
  docker/           Dockerfiles وملفات Compose والإعدادات
  .github/          Workflows
  docker-compose.yml
  package.json      Workspaces
```

**ليه `packages/shared`؟** عشان نوع التذكرة وحالاتها وقواعدها تتكتب مرة واحدة، والواجهة تاخد نفس النوع اللي الـAPI بيرجّعه. أي اختلاف بين الاتنين يبقى خطأ Compile مش خطأ وقت تشغيل. ده بيمنع أشهر مشكلة في مشاريع React+Node: الواجهة فاهمة شكل البيانات غلط.

**ليه `packages/config`؟** إعدادات الـLint والـTS واحدة على المستودع كله، فمفيش ملف بيتفلت من القواعد.

---

## 5. خريطة وحدات الـBackend

كل صف = NestJS Module. عمود "بيعتمد على" هو الحدود المسموحة للاستدعاء؛ أي اعتماد خارج الجدول ده يُعتبر خرق معماري ويترفض في المراجعة.

| الوحدة | المسؤولية | بيعتمد على | ملاحظات |
|--------|-----------|------------|---------|
| `auth` | تسجيل، دخول، Refresh، تحقق بريد، استعادة كلمة سر، جلسات | users، organizations، memberships، mail | بيكتب `user_sessions` |
| `users` | إدارة المستخدمين والملف الشخصي | roles، memberships | |
| `organizations` | الشركة، إعداداتها، الأعضاء، الدعوات | memberships، roles، subscriptions | |
| `memberships` | العضوية والدور داخل الشركة | roles | القلب اللي عليه Tenant Guard |
| `roles` | الأدوار الافتراضية والمخصصة | permissions | |
| `permissions` | كتالوج الصلاحيات والتحقق | — | |
| `departments` | الأقسام وأعضاؤها | memberships | |
| `customers` | العملاء وملاحظاتهم | files، audit | |
| `tickets` | التذاكر، الحالات، التعيين، الرسائل، الملاحظات، المرفقات، النشاط | customers، departments، sla، files، notifications، audit | أكبر وحدة |
| `conversations` | المحادثات والمشاركون والرسائل | files، notifications | |
| `messages` | منطق الرسالة الواحدة (إنشاء، إيديمبوتنسي، قراءة) | conversations، tickets | مشترك بين الاتنين |
| `attachments` | ربط الملفات بالكيانات | files | |
| `sla` | السياسات، ساعات العمل، الإجازات، الحساب، التجاوزات | tickets | حاسبة مستقلة قابلة للاختبار |
| `knowledge-base` | المقالات، التصنيفات، الترجمات، التقييم | files، search | |
| `notifications` | الإنشاء، التفضيلات، التسليم | mail، jobs | |
| `analytics` | KPI، التقارير، التصدير | tickets، sla، csat | قراءة فقط |
| `subscriptions` | الخطط، الاشتراك، الحدود، الاستهلاك | organizations، billing | |
| `billing` | الفواتير، المدفوعات، المحاكاة، الـWebhooks | subscriptions، jobs | |
| `audit-logs` | كتابة وقراءة السجل | — | كتابة فقط لغيره |
| `search` | البحث الشامل الواعي بالصلاحيات | كل الوحدات (قراءة) | |
| `files` | الرفع، التخزين، الروابط الموقعة، الفحص | storage provider | |
| `platform-admin` | إدارة الشركات والخطط وإعدادات المنصة | organizations، subscriptions | معزول |
| `mail` | مزود البريد + القوالب بلغتين | — | Provider |
| `jobs` | تعريف الـQueues والـProcessors والـSchedulers | كل الوحدات | Worker |
| `gateways` | Socket.IO: المصادقة، الغرف، الأحداث | auth، conversations، notifications | |

**قاعدة الحدود:** `analytics` و`search` بيقروا من جداول وحدات تانية، وده مسموح استثناءً لأنهم للقراءة فقط. أي وحدة تانية بتقرا جدول مش بتاعها = خرق.

---

## 6. دورة حياة الطلب والطبقات

```mermaid
sequenceDiagram
    participant C as Client
    participant MW as Middleware (request-id, helmet, cors, body-limit)
    participant G1 as JwtAuthGuard
    participant G2 as TenantGuard
    participant G3 as PermissionGuard
    participant P as ValidationPipe (Zod DTO)
    participant CT as Controller
    participant S as Service
    participant R as Repository
    participant PX as Prisma (tenant extension)
    participant DB as PostgreSQL

    C->>MW: POST /api/v1/tickets/:id/assign
    MW->>G1: توكن صالح؟
    G1->>G2: claims: sub, org, role
    G2->>G3: membership نشطة + الشركة مطابقة
    G3->>P: tickets.assign موجودة؟
    P->>CT: DTO مُتحقق منه
    CT->>S: assignTicket(id, dto, ctx)
    S->>R: transaction
    R->>PX: update where id AND organization_id
    PX->>DB: SQL مع organization_id إجباري
    DB-->>S: نتيجة
    S->>S: audit + notification + socket event
    S-->>C: 200 + ticket
```

### 6.1 قواعد الطبقات

| الطبقة | مسموح لها | ممنوع عليها |
|--------|-----------|-------------|
| **Controller** | استقبال الطلب، قراءة الـContext، استدعاء Service واحد، إرجاع DTO | أي منطق عمل، أي استعلام، أي شرط صلاحية يدوي |
| **Service** | منطق العمل، التنسيق بين الوحدات، بدء Transactions، إصدار الأحداث | الوصول المباشر لـPrisma أو SQL |
| **Repository** | الاستعلامات، الـIncludes، الـPagination، الفهارس | أي قاعدة عمل، أي تحقق صلاحيات |
| **Prisma Extension** | حقن `organization_id`، منع الاستعلام بلا شركة، Soft Delete | منطق عمل |
| **Guard** | المصادقة، العضوية، الصلاحية | قراءة البيانات وإرجاعها |
| **Interceptor** | Audit، تنسيق الرد، توقيت، Request ID | تغيير نتيجة العملية |
| **Filter** | تحويل الأخطاء لشكل موحد | كتم الأخطاء |

### 6.2 قاعدة "المكان الواحد"

| القاعدة | مكانها الوحيد | ممنوع تتكرر في |
|---------|----------------|-----------------|
| انتقالات حالة التذكرة | `tickets/domain/ticket-state.machine.ts` | الواجهة، الـController، الـRepository |
| حساب SLA | `sla/domain/sla-calculator.ts` | التقارير، الواجهة، الـJobs |
| حدود الخطة | `subscriptions/domain/plan-limits.ts` | الواجهة، الـGuards المتفرقة |
| كتالوج الصلاحيات | `permissions/permission-catalog.ts` | الواجهة، قاعدة البيانات كنص حر |
| قواعد الإشعار | `notifications/domain/notification-rules.ts` | الـServices المختلفة |

الواجهة بتاخد نفس القواعد من `packages/shared` للعرض (إظهار/إخفاء زر)، لكن الحكم النهائي في الـBackend. ده مش تكرار منطق، ده عرض لقاعدة واحدة معرّفة مرة واحدة.

---

## 7. عزل الشركات — طبقات التنفيذ

التفصيل الأمني وإثبات العزل في `04-security.md`. هنا المكان اللي العزل بيتفرض فيه تقنيًا.

| الطبقة | بتعمل إيه | لو فشلت |
|--------|-----------|---------|
| 1. Claims | التوكن فيه `sub` و`org` و`role`، والـ`org` جاي من اختيار المستخدم بس بعد التحقق | — |
| 2. TenantGuard | بيتأكد إن العضوية نشطة في الشركة المطلوبة، وبيحط `TenantContext` في الطلب | 403 |
| 3. Prisma Extension | بيحقن `organization_id` في كل `where` و`create` لكل جدول فيه العمود، وبيرفض الاستعلام لو الـContext فاضي | استثناء يوقف الطلب |
| 4. Repository | كل استعلام بيكتب `organization_id` صريح كمان (حزام وحمّالة) | مراجعة كود |
| 5. RLS في PostgreSQL | سياسة على مستوى الجدول بتمنع صفوف شركة تانية حتى لو استعلام اتكتب غلط | صفر صفوف |
| 6. اختبارات | محاولات وصول متعمدة بـIDs شركة تانية في كل كيان | فشل الـCI |

**القرار:** الطبقات 1-4 إجبارية في كل المراحل. الطبقة 5 (RLS) تُنفذ على الجداول الحساسة (tickets، ticket_messages، customers، conversations، conversation_messages، stored_files، audit_logs) لأنها الأغلى في التسريب، وتُوثق طريقة التعامل مع الـConnection Pooling. التفاصيل والبديل في `11-decisions-needed.md` (قرار D-03).

---

## 8. Redis وBullMQ

### 8.1 استخدامات Redis

| الاستخدام | المفتاح | TTL | الإبطال |
|-----------|---------|-----|---------|
| كاش الصلاحيات | `perm:{org}:{userId}:{version}` | ١٥ دقيقة | `version` يزيد عند أي تغيير دور/صلاحية |
| كاش إعدادات الشركة | `org:settings:{orgId}` | ٣٠ دقيقة | كتابة مباشرة على الإعدادات |
| كاش حدود الخطة والاستهلاك | `plan:{orgId}` | ٥ دقائق | عند إنشاء/حذف كيان محسوب |
| Rate limiting | `rl:{scope}:{key}` | نافذة زمنية | تلقائي |
| عدّاد غير المقروء | `unread:{orgId}:{userId}` | — | عند القراءة |
| Pub/Sub للـSocket.IO | قنوات Socket.IO | — | — |
| حالات مؤقتة (Typing، Online) | `presence:{orgId}:{userId}` | ٦٠ ثانية | — |

**قاعدة الكاش:** ممنوع كاش لأي بيانات بدون TTL ومفتاح فيه `organizationId`. أي مفتاح بلا شركة = عزل مكسور.

### 8.2 الطوابير

| Queue | المهمة | المحاولات | Backoff | ماذا يحدث عند الفشل النهائي |
|-------|--------|-----------|---------|------------------------------|
| `mail` | إرسال بريد (تحقق، دعوة، إشعار) | ٥ | أسّي ١د → ١٦د | Dead Letter + إشعار داخلي للمسؤول |
| `notifications` | إنشاء إشعارات داخلية لمجموعة مستلمين | ٣ | أسّي | DLQ + تسجيل |
| `sla-scan` | فحص دوري للتذاكر القريبة من التجاوز | ١ | — | إعادة الجدولة |
| `sla-breach` | تثبيت تجاوز | ٣ | ثابت ٣٠ث | DLQ + تنبيه |
| `reports-export` | توليد CSV/XLSX/PDF | ٢ | خطي | DLQ + حالة فشل في `report_exports` |
| `subscription-lifecycle` | انتهاء Trial، Past Due، Expiry | ٣ | أسّي | DLQ + إشعار مالك الشركة |
| `files-scan` | فحص الملف (نقطة تكامل) | ٣ | أسّي | الملف يبقى `pending_scan` ويُمنع تحميله |
| `search-index` | تحديث فهرس البحث | ٣ | أسّي | إعادة بناء ليلية |

**قرارات تشغيلية:**
- كل مهمة بتاخد `jobId` ثابت مشتق من الكيان والحدث، فإعادة الإرسال ما تكررش الشغل (Idempotent by design).
- كل مهمة بتحمل `organizationId` في بياناتها، والـWorker بيحطها في `TenantContext` قبل التنفيذ. مهمة بدون شركة = مرفوضة.
- الـDead Letter مش مخزن ساكت: له صفحة في لوحة المنصة (لاحقًا) وتسجيل في الـAudit.

### 8.3 الجدولة

`sla-scan` كل دقيقة (نافذة ١٥ دقيقة لكل سياسة)، `subscription-lifecycle` يوميًا، `search-index` rebuild أسبوعيًا. الجدولة بـBullMQ Repeatable Jobs مش `setInterval`، عشان تشتغل صح مع أكثر من نسخة.

---

## 9. Socket.IO

| البند | التصميم |
|-------|---------|
| المصادقة | نفس توكن الـAccess عبر `handshake.auth`، والتحقق في `handleConnection` قبل أي غرفة |
| الغرف | `org:{orgId}` للبث العام، `conv:{conversationId}` للمحادثة، `user:{userId}` للإشعارات |
| العزل | الانضمام للغرفة بيتأكد من العضوية والشركة من قاعدة البيانات، مش من اسم الغرفة |
| الإرسال | `message:send` بترجّع Ack بعد حفظ الرسالة في قاعدة البيانات — مفيش "تم" قبل الحفظ |
| التكرار | `clientMessageId` إجباري، وفهرس فريد `(conversation_id, client_message_id)` بيمنع التكرار |
| إعادة الاتصال | العميل بيبعت `lastEventId` لكل محادثة، والسيرفر بيرجّع الفرق |
| التوسع | `@socket.io/redis-adapter` عشان أكثر من نسخة API تشتغل مع بعض |
| المؤشرات | Typing/Online في Redis بـTTL، مش في الذاكرة |
| الاستحقاق | أي حدث Socket بيعدي على نفس فحص الصلاحية اللي الـREST بيعدي عليه |

**ممنوع:** الاعتماد على غرفة كوسيلة حماية (TEN، COM-16). الغرفة تحسين أداء، والحماية من التحقق.

---

## 10. التخزين والملفات

واجهة واحدة `StorageProvider` بتنفيذين:

| التنفيذ | متى | التفاصيل |
|---------|-----|----------|
| `LocalDiskStorage` | التطوير وعلى جهازك | مجلد `var/uploads`، روابط موقعة موقّعة محليًا بـHMAC ومدة صلاحية |
| `S3Storage` | الإنتاج | S3 أو R2 أو MinIO، روابط Presigned |

**دورة حياة الملف:** `pending` (اترفع) → `pending_scan` (لو الفحص مفعّل) → `available` → `deleted`. التحميل مسموح في `available` بس، وصاحبه لازم يكون في نفس الشركة وعنده صلاحية على الكيان المرتبط.

---

## 11. اللغات والاتجاه

- **الترجمة:** i18next بـ١٤ namespace لكل لغة، ومفتاح مفقود في التطوير = خطأ ظاهر مش نص إنجليزي صامت.
- **الاتجاه:** `dir` على `<html>` بيتغير مع اللغة، وكل المسافات والحدود بـLogical Properties. مفيش ملف CSS منفصل لـRTL — نفس الملفات بتشتغل في الاتجاهين.
- **الأرقام والتواريخ:** `Intl` بتنسيق موحد، والتخزين UTC دائمًا، والعرض بمنطقة المستخدم.
- **المحتوى ثنائي اللغة:** المقالات بتترجم بجدول `article_translations`، وكل لغة لها حالة نشر مستقلة.
- **التفصيل الكامل:** `08-design-system.md` (القسم 7).

---

## 12. عبر-الوحدات (Cross-cutting)

| البند | القرار |
|-------|--------|
| **التهيئة** | `@nestjs/config` + Zod Schema للتحقق من متغيرات البيئة عند البدء. متغير ناقص = التطبيق ما يقلعش |
| **اللوج** | `pino` بـJSON، فيه `requestId` و`orgId` و`userId`، ومحذوف منه الحقول الحساسة تلقائيًا |
| **شكل الخطأ** | `{ error: { code, message, details?, requestId } }` موحد، ورسالة مترجمة على العميل بمفتاح `code` |
| **Pagination** | `?page=1&pageSize=20` مع `{ data, meta: { page, pageSize, total, totalPages } }`، وسقف ١٠٠ |
| **Idempotency** | ترويسة `Idempotency-Key` على المسارات المالية ومسارات الإنشاء الحساسة، مخزنة في Redis ٢٤ ساعة |
| **Audit** | Interceptor + استدعاء صريح في الخدمات للأحداث المهمة، ويكتب في Transaction نفسها |
| **Health** | `/health` (شامل) و`/health/live` و`/health/ready` (DB + Redis) |
| **الأمان العام** | Helmet، CORS بقائمة أصول، حد لحجم الطلب، Rate limit عام + خاص بالدخول |
| **النسخ** | `/api/v1` ثابت، وأي تغيير كاسر يبقى `v2` مش تعديل صامت |
| **التوقيت** | كل تواريخ قاعدة البيانات `timestamptz`، وكل حساب عمل بياخد `timezone` صريح |

---

## 13. Docker — المسار الافتراضي من أول يوم

**القرار:** التطوير والنشر بيشتغلوا بـDocker Compose. المسار ده هو الافتراضي، وأي مسار تاني (تشغيل مباشر على ويندوز) بديل موثق للطوارئ، مش الأساس. السبب إن النظام محتاج PostgreSQL وRedis وهمّ مش بيشتغلوا صح على ويندوز بنفس السلوك (Redis مالوش نسخة رسمية لويندوز؛ البديل Memurai أو WSL2).

### 13.1 الخدمات في `docker-compose.yml`

| الخدمة | الصورة | المنفذ | Healthcheck | ملاحظات |
|--------|--------|--------|-------------|---------|
| `postgres` | `postgres:16-alpine` | 5432 | `pg_isready` كل ٥ث | Volume دائم `pgdata`، و`POSTGRES_DB=nexadesk` |
| `redis` | `redis:7-alpine` | 6379 | `redis-cli ping` | `--appendonly yes` للثبات |
| `migrate` | بناء `api` | — | — | `prisma migrate deploy` ثم يخرج. `depends_on: postgres (healthy)` |
| `seed` | بناء `api` | — | — | يعمل بأمر يدوي `--profile seed` مش تلقائي |
| `api` | بناء `api` | 4000 | `GET /health/ready` | `depends_on: migrate (completed)` و`redis (healthy)` |
| `worker` | بناء `api` (نفس الصورة) | — | — | أمر `node dist/worker.js`، نفس البيئة |
| `web` | بناء `web` (nginx) | 3000 | `GET /` | بيعمل Proxy لـ`/api` و`/socket.io` |
| `mailhog` | `axllent/mailpit` | 8025 | — | بروفايل `dev` بس: يمسك البريد بدل إرساله |

**قاعدة:** `docker compose up --build` بيطلع بيئة كاملة شغالة على `http://localhost:3000` بدون أي خطوة يدوية زيادة (PART 32). أول تشغيل بس محتاج `--profile seed` لتحميل البيانات التجريبية.

**الإصدارات المكتوبة في المستند (Postgres 16، Redis 7، Node 22، Nginx 1.27) إرشادية.** بتُثبّت نهائيًا في Phase 1 على أحدث إصدار مستقر متوافق وقت البدء، وتُسجل في ملفات المشروع (STK-12).

### 13.2 Dockerfile الـAPI (تصميم جاهز للنقل)

```dockerfile
# ---- deps ----
FROM node:22-alpine AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
COPY packages/config/package.json packages/config/
RUN pnpm install --frozen-lockfile

# ---- build ----
FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm --filter @nexadesk/shared build \
 && pnpm --filter @nexadesk/api exec prisma generate \
 && pnpm --filter @nexadesk/api build

# ---- runtime ----
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/apps/api/dist ./dist
COPY --from=build --chown=app:app /app/apps/api/prisma ./prisma
COPY --from=build --chown=app:app /app/packages/shared/dist ./packages/shared/dist
USER app
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
```

نقاط التصميم: بناء متعدد المراحل (الصورة النهائية بدون أدوات البناء)، مستخدم غير جذري، `prisma generate` في البناء مش في التشغيل، Healthcheck حقيقي، ومافيش أسرار في الصورة.

### 13.3 Dockerfile الـWeb (تصميم)

مرحلتان: `build` بـ`node:22-alpine` بتعمل `pnpm --filter web build`، و`runtime` بـ`nginx:1.27-alpine` بتاخد `dist` + `nginx.conf`. الـ`nginx.conf` فيه: توجيه كل مسارات SPA لـ`index.html`، Proxy لـ`/api` و`/socket.io` (مع `Upgrade` headers للـWebSocket)، ضغط gzip/brotli، وترويسات أمان (CSP، HSTS في الإنتاج).

### 13.4 متغيرات البيئة (القائمة الملزمة)

| المتغير | مثال | إجباري | ملاحظة |
|---------|------|--------|--------|
| `NODE_ENV` | `development` | نعم | |
| `DATABASE_URL` | `postgresql://nexadesk:pass@postgres:5432/nexadesk` | نعم | |
| `REDIS_URL` | `redis://redis:6379` | نعم | |
| `JWT_ACCESS_SECRET` | — | نعم | ≥ ٣٢ بايت، ممنوع في المستودع |
| `JWT_REFRESH_SECRET` | — | نعم | منفصل عن الـAccess |
| `ACCESS_TOKEN_TTL` | `15m` | نعم | |
| `REFRESH_TOKEN_TTL` | `7d` | نعم | |
| `COOKIE_DOMAIN` / `COOKIE_SECURE` | — | نعم | `secure=true` في الإنتاج |
| `CORS_ORIGINS` | `http://localhost:3000` | نعم | قائمة صريحة |
| `STORAGE_DRIVER` | `local` \| `s3` | نعم | |
| `STORAGE_LOCAL_PATH` | `/app/var/uploads` | شرطي | |
| `S3_*` | endpoint/bucket/key/secret | شرطي | لو `s3` |
| `MAIL_DRIVER` | `smtp` \| `log` | نعم | |
| `SMTP_*` | host/port/user/pass/from | شرطي | |
| `PAYMENTS_DRIVER` | `simulated` | نعم | النسخة الأولى |
| `APP_URL` | `http://localhost:3000` | نعم | لروابط البريد |
| `DEFAULT_LOCALE` | `ar` | نعم | |
| `LOG_LEVEL` | `info` | نعم | |
| `RATE_LIMIT_*` | — | لا | قيم افتراضية موثقة |

`apps/api/.env.example` هو المرجع الحرفي، ومتغير ناقص = فشل بدء واضح.

### 13.5 الـCI (PART 32)

```yaml
# تصميم .github/workflows/ci.yml
jobs:
  quality:
    - pnpm install --frozen-lockfile
    - pnpm typecheck
    - pnpm lint
  unit:
    - pnpm test -- --coverage
  integration:
    services: [postgres:16, redis:7]     # خدمات الـCI
    - pnpm test:e2e:api
  build:
    - pnpm --filter web build
    - pnpm --filter api build
    - docker build (بدون push) للتأكد إن الصور تتبني
```

الفشل في أي خطوة = فشل الـWorkflow. مفيش `continue-on-error` على Type Check أو Tests.

---

## 14. قرارات معمارية (ADRs)

كل قرار: السياق، البدائل، القرار، والنتيجة. القرارات اللي محتاجة موافقتك متجمعة كمان في `11-decisions-needed.md`.

| # | القرار | البدائل المرفوضة | السبب | النتيجة (Trade-off) |
|---|--------|------------------|-------|----------------------|
| ADR-01 | عمود `organization_id` على كل جدول + Prisma Extension + RLS للجداول الحساسة | قاعدة بيانات لكل شركة؛ Schema لكل شركة | قاعدة واحدة أبسط وأرخص وأسرع للتطوير، والـRLS بيدي طبقة دفاع | لازم انضباط صارم في كل استعلام جديد؛ اختبارات العزل إجبارية |
| ADR-02 | REST + OpenAPI بدل GraphQL | GraphQL | PART 27 بيحدد REST، وSwagger مطلوب، والفريق أصغر تعقيدًا | عدد مسارات أكبر، لكن عقد واضح وتوثيق تلقائي |
| ADR-03 | JWT في HttpOnly Cookie + Refresh Rotation + CSRF Token | LocalStorage | PART 7 بيمنع LocalStorage صريحًا | لازم إعداد CSRF وCORS بدقة، ومفيش API عام بسيط للـMobile |
| ADR-04 | Prisma ORM + استعلامات SQL للتقارير | Query builder خام | Prisma بيدي أنواع وأمان من الحقن وسرعة تطوير | استعلامات التقارير المعقدة بـ`$queryRaw` مع Prisma.sql |
| ADR-05 | Monorepo + `packages/shared` | مستودعان منفصلان | عقد واحد للأنواع بين الواجهة والـAPI | بناء أطول شوية وإدارة نسخ داخلية |
| ADR-06 | API وWorker نفس الصورة | صورتان مختلفتان | منطق واحد، نشر أبسط | الـWorker بياخد نفس الذاكرة |
| ADR-07 | Soft Delete + أرشفة للتذاكر والعملاء والمستخدمين | حذف فعلي | PART 25 بيمنع فقدان السجلات المرتبطة | كل استعلام لازم يستثني المحذوف؛ فهارس جزئية |
| ADR-08 | Storage Provider بواجهة واحدة (local/s3) | S3 فقط | التطوير بدون حساب مدفوع | مسارين لازم يتختبروا |
| ADR-09 | Mail Provider بواجهة واحدة (log/smtp) | SMTP فقط | التطوير بدون مزود | البريد مش "حقيقي" محليًا، وده موثق |
| ADR-10 | BullMQ للجداول الزمنية بدل `@nestjs/schedule` | Cron داخلي | PART 16/P29 بيطلبوا معالجة خلفية وRetry | اعتماد على Redis في التشغيل |
| ADR-11 | حساب SLA كدالة نقية (Pure Function) | حساب داخل الـService | قابل للاختبار وحده بدون قاعدة بيانات | لازم تمرير كل المدخلات (سياسة، تقويم، إجازات، أحداث) صريح |
| ADR-12 | كل الأحداث المهمة بتمر من `EventBus` داخلي واحد | استدعاءات مباشرة متفرقة | Audit + Notification + Socket في مكان واحد | تعقيد إضافي بسيط، ومكسب كبير في الاتساق |

---

## 15. خارج النطاق المعماري (صراحة)

- **مفيش Microservices.** المنتج كوحدة نشر واحدة (Modular Monolith). التقسيم لخدمات في هذا الحجم بيدفع تعقيد شبكة وبيانات بدون مقابل.
- **مفيش Event Sourcing.** الـAudit Log بيسجل ما حدث، لكن الحالة الحقيقية في الجداول.
- **مفيش Multi-Region ولا Sharding.** تصميم الشركة الواحدة بيكفي لأحجام الاستخدام المتوقعة.
- **مفيش Native Mobile.** الويب المتجاوب هو التطبيق.
- **مفيش تكامل دفع حقيقي في النسخة الأولى.** واجهة + محاكاة + عقد Webhook.

لو أي واحدة من دول بقت مطلوبة، دي مراجعة معمارية جديدة مش إضافة بسيطة.
