# 07 — تصميم الـAPI

**المصدر:** PART 27 (المواصفات المرجعية)، PART 26 (الطبقات)، PART 13 (Socket.IO)، PART 20 (Webhooks).
**المرتبط:** الصلاحيات في `05-permissions.md`، القواعد في `06-business-rules.md`.

---

## 1. الاتفاقيات

| البند | القرار |
|-------|--------|
| المسار الأساسي | `/api/v1` |
| النقل | JSON فقط (`application/json`)، ما عدا الرفع (`multipart/form-data`) |
| المصادقة | كوكي `access_token` (HttpOnly) + ترويسة `X-CSRF-Token` للطلبات المعدّلة |
| الشركة | من التوكن، وممنوع تمريرها في المسار أو الـBody |
| التقسيم | `?page=1&pageSize=20` (حد أقصى ١٠٠) |
| الترتيب | `?sort=-created_at,priority` (سالب = تنازلي) |
| الفلترة | `?filter[status]=open&filter[priority]=high,critical&filter[created_at][gte]=2026-12-01` |
| البحث | `?q=` على الموارد اللي ليها بحث |
| الحقول | `?include=customer,assignee` لتحميل العلاقات المطلوبة فقط |
| التوقيت | ISO 8601 بـUTC، والعرض بيتم على العميل بمنطقة المستخدم |
| اللغة | ترويسة `Accept-Language: ar` أو `en` لرسائل الأخطاء والقوالب |
| الأخطاء | `{ error: { code, message, details?, requestId } }` |
| Idempotency | ترويسة `Idempotency-Key` إجبارية على مسارات الإنشاء الحساسة والمالية |
| الحالة | 200/201/204 للنجاح، 400/401/403/404/409/422/429/500 للأخطاء |
| التوثيق | Swagger على `/api/docs` (مقفول في الإنتاج إلا للمنصة) |

**قاعدة 404 مش 403:** أي كيان مش موجود **أو** مش في نطاق المستخدم بيرجّع 404. السبب: 403 بيأكد وجود الصف، وده تسريب معلومة (T-02).

---

## 2. كتالوج أكواد الأخطاء

| الكود | HTTP | المعنى |
|-------|------|--------|
| `AUTH_INVALID_CREDENTIALS` | 401 | بريد أو كلمة مرور غلط |
| `AUTH_TOKEN_EXPIRED` | 401 | التوكن منتهي |
| `AUTH_REFRESH_REUSED` | 401 | إعادة استخدام Refresh — كل الجلسات اتلغت |
| `AUTH_ACCOUNT_LOCKED` | 423 | الحساب مقفول مؤقتًا |
| `AUTH_EMAIL_NOT_VERIFIED` | 403 | البريد غير محقق |
| `TENANT_REQUIRED` | 400 | مسار شركة بلا شركة في السياق |
| `TENANT_FORBIDDEN` | 403 | العضوية غير نشطة أو الشركة موقوفة |
| `PERMISSION_DENIED` | 403 | الصلاحية غير موجودة |
| `PLAN_LIMIT_REACHED` | 403 | الكتابة دي هتعدّي حد الخطة. الرد فيه `details: { kind, used, limit, plan }` — `kind` واحد من `users`/`customers`/`tickets`/`storage`. المؤسسة اللي ملهاش اشتراك نشط مش بتترفض |
| `NOT_FOUND` | 404 | غير موجود أو خارج النطاق |
| `VALIDATION_FAILED` | 422 | مدخلات غير صالحة + تفاصيل الحقول |
| `TICKET_INVALID_TRANSITION` | 409 | انتقال حالة غير مسموح |
| `TICKET_CONFLICT` | 409 | تعديل متزامن (Optimistic Lock) |
| `DEPARTMENT_HAS_ACTIVE_TICKETS` | 409 | منع حذف قسم |
| `LAST_OWNER_PROTECTED` | 409 | منع تعطيل آخر مالك |
| `PLAN_LIMIT_EXCEEDED` | 402 | تجاوز حد الخطة |
| `SUBSCRIPTION_READ_ONLY` | 402 | الاشتراك منتهي |
| `FILE_TYPE_NOT_ALLOWED` | 422 | نوع ملف ممنوع |
| `FILE_TOO_LARGE` | 413 | حجم زائد |
| `FILE_NOT_READY` | 409 | الملف لسه بيتفحص |
| `IDEMPOTENCY_CONFLICT` | 409 | نفس المفتاح بطلب مختلف |
| `RATE_LIMITED` | 429 | تجاوز الحد |
| `CSRF_INVALID` | 403 | توكن CSRF غير صالح |
| `SLA_POLICY_MISSING` | 409 | أولوية بلا سياسة نشطة |
| `INVITATION_INVALID` | 410 | دعوة منتهية/ملغاة/مستخدمة |
| `WEBHOOK_SIGNATURE_INVALID` | 400 | توقيع Webhook غلط |
| `INTERNAL_ERROR` | 500 | خطأ غير متوقع (بتفاصيل في اللوج فقط) |

---

## 3. المسارات

**العمود "صلاحية":** الصلاحية المطلوبة؛ `—` = مسار عام أو مصادقة فقط.

### 3.1 المصادقة

| Method | Path | صلاحية | الغرض |
|--------|------|--------|-------|
| POST | `/auth/register` | — | تسجيل شركة + مالك (٩ خطوات في Transaction) |
| POST | `/auth/login` | — | دخول + كوكيز |
| POST | `/auth/logout` | مصادقة | إنهاء الجلسة |
| POST | `/auth/refresh` | كوكي Refresh | تجديد مع Rotation |
| POST | `/auth/forgot-password` | — | رد موحد دائمًا |
| POST | `/auth/reset-password` | توكن | تعيين كلمة جديدة + إلغاء الجلسات |
| POST | `/auth/verify-email` | توكن | تحقق البريد |
| POST | `/auth/resend-verification` | مصادقة | إعادة إرسال |
| GET | `/auth/sessions` | مصادقة | الجلسات النشطة |
| DELETE | `/auth/sessions/:id` | مصادقة | إلغاء جلسة |
| GET | `/auth/me` | مصادقة | المستخدم + الشركات + الصلاحيات |

### 3.2 الشركة والعضوية والدعوات

| Method | Path | صلاحية | الغرض |
|--------|------|--------|-------|
| GET | `/organizations/current` | `settings.view` | بيانات الشركة |
| PATCH | `/organizations/current` | `settings.manage` | تعديل البيانات |
| GET | `/organizations/current/settings` | `settings.view` | الإعدادات |
| PATCH | `/organizations/current/settings` | `settings.manage` | تعديل الإعدادات |
| GET | `/organizations/members` | `memberships.view` | الأعضاء |
| POST | `/organizations/invitations` | `users.invite` | دعوة |
| GET | `/organizations/invitations` | `users.invite` | الدعوات المعلقة |
| POST | `/organizations/invitations/:id/resend` | `users.invite` | إعادة إرسال |
| DELETE | `/organizations/invitations/:id` | `users.invite` | إلغاء |
| POST | `/invitations/:token/accept` | — | قبول دعوة |
| GET | `/organizations/usage` | `billing.view` | الاستهلاك مقابل الحدود |

### 3.3 المستخدمون والأدوار

| Method | Path | صلاحية | الغرض |
|--------|------|--------|-------|
| GET | `/users` | `users.view` | القائمة + فلاتر |
| POST | `/users` | `users.create` | إنشاء |
| GET | `/users/:id` | `users.view` | التفاصيل |
| PATCH | `/users/:id` | `users.update` | تعديل |
| PATCH | `/users/:id/status` | `users.deactivate` | تعطيل/تفعيل |
| PATCH | `/users/:id/role` | `users.role.assign` | تغيير الدور |
| PATCH | `/users/:id/departments` | `users.department.assign` | الأقسام |
| GET | `/users/:id/activity` | `users.activity.view` | النشاط |
| GET | `/roles` | `roles.view` | الأدوار |
| POST | `/roles` | `roles.create` | دور مخصص |
| PATCH | `/roles/:id` | `roles.update` | تعديل |
| DELETE | `/roles/:id` | `roles.delete` | حذف/تعطيل |
| GET | `/permissions` | `permissions.view` | كتالوج الصلاحيات |

### 3.4 الأقسام والعملاء

| Method | Path | صلاحية | الغرض |
|--------|------|--------|-------|
| GET | `/departments` | `departments.view` | القائمة |
| POST | `/departments` | `departments.create` | إنشاء |
| GET | `/departments/:id` | `departments.view` | التفاصيل + الأعضاء |
| PATCH | `/departments/:id` | `departments.update` | تعديل |
| DELETE | `/departments/:id` | `departments.delete` | تعطيل (بفحص التذاكر) |
| POST | `/departments/:id/members` | `departments.members.manage` | إضافة عضو |
| DELETE | `/departments/:id/members/:membershipId` | `departments.members.manage` | إزالة عضو |
| GET | `/customers` | `customers.view` | القائمة |
| POST | `/customers` | `customers.create` | إنشاء |
| GET | `/customers/:id` | `customers.view` | الملف |
| PATCH | `/customers/:id` | `customers.update` | تعديل |
| PATCH | `/customers/:id/status` | `customers.deactivate` | تعطيل |
| GET | `/customers/:id/tickets` | `tickets.view` | تذاكر العميل |
| GET | `/customers/:id/conversations` | `conversations.view` | محادثاته |
| GET | `/customers/:id/activity` | `customers.view` | النشاط |
| GET | `/customers/:id/notes` | `customers.note.view` | الملاحظات |
| POST | `/customers/:id/notes` | `customers.note.create` | ملاحظة |
| GET | `/customers/export` | `customers.export` | تصدير (Job) |

### 3.5 التذاكر

| Method | Path | صلاحية | الغرض |
|--------|------|--------|-------|
| GET | `/tickets` | `tickets.view` | القائمة + فلاتر + ترتيب |
| POST | `/tickets` | `tickets.create` | إنشاء |
| GET | `/tickets/:id` | `tickets.view` | التفاصيل |
| PATCH | `/tickets/:id` | `tickets.update` | تعديل (بـ`version`) |
| PATCH | `/tickets/:id/status` | `tickets.update` | تغيير حالة (بمرور على المصفوفة) |
| PATCH | `/tickets/:id/priority` | `tickets.update` | أولوية + إعادة SLA |
| POST | `/tickets/:id/assign` | `tickets.assign` | تعيين |
| POST | `/tickets/:id/assign-me` | `tickets.assign.self` | تعيين لنفسي |
| POST | `/tickets/:id/transfer` | `tickets.transfer` | نقل قسم |
| POST | `/tickets/:id/replies` | `tickets.reply` | رد عام |
| POST | `/tickets/:id/internal-notes` | `tickets.note.internal` | ملاحظة داخلية |
| GET | `/tickets/:id/messages` | `tickets.view` | الرسائل (مع فلترة داخلية) |
| GET | `/tickets/:id/activities` | `tickets.view` | النشاط |
| POST | `/tickets/:id/attachments` | `tickets.attachment.upload` | مرفق |
| POST | `/tickets/:id/resolve` | `tickets.resolve` | حل |
| POST | `/tickets/:id/close` | `tickets.close` | إغلاق |
| POST | `/tickets/:id/reopen` | `tickets.reopen` | إعادة فتح |
| GET | `/tickets/:id/sla` | `sla.view` | حالة SLA + المتبقي |
| POST | `/tickets/bulk` | `tickets.bulk` | إجراء جماعي |
| GET | `/tickets/export` | `tickets.export` | تصدير CSV |
| GET | `/tickets/filters` | `tickets.view` | الفلاتر المحفوظة |
| POST | `/tickets/filters` | `tickets.filters.save` | حفظ فلتر |
| DELETE | `/tickets/filters/:id` | `tickets.filters.save` | حذف فلتر |

### 3.6 المحادثات

| Method | Path | صلاحية | الغرض |
|--------|------|--------|-------|
| GET | `/conversations` | `conversations.view` | القائمة |
| POST | `/conversations` | `conversations.create` | بدء محادثة |
| GET | `/conversations/:id` | `conversations.view` | التفاصيل |
| GET | `/conversations/:id/messages` | `conversations.view` | الرسائل (Pagination) |
| POST | `/conversations/:id/messages` | `conversations.create` | إرسال (مع `clientMessageId`) |
| POST | `/conversations/:id/read` | `conversations.view` | تعليم كمقروء |
| POST | `/conversations/:id/assign` | `conversations.assign` | تعيين |
| POST | `/conversations/:id/close` | `conversations.close` | إغلاق |

### 3.7 الإشعارات والإعدادات الشخصية

| Method | Path | صلاحية | الغرض |
|--------|------|--------|-------|
| GET | `/notifications` | مصادقة | القائمة + غير المقروء |
| GET | `/notifications/unread-count` | مصادقة | العدّاد |
| PATCH | `/notifications/:id/read` | مصادقة | مقروء |
| POST | `/notifications/read-all` | مصادقة | الكل مقروء |
| DELETE | `/notifications/:id` | مصادقة | حذف |
| GET | `/me/preferences` | مصادقة | تفضيلات الإشعارات |
| PATCH | `/me/preferences` | مصادقة | تعديل التفضيلات |
| PATCH | `/me/profile` | مصادقة | الاسم/الصورة/الهاتف |
| PATCH | `/me/password` | مصادقة | كلمة المرور |
| PATCH | `/me/locale` | مصادقة | اللغة والمنطقة الزمنية |

### 3.8 SLA وقاعدة المعرفة

| Method | Path | صلاحية | الغرض |
|--------|------|--------|-------|
| GET | `/sla/policies` | `sla.view` | السياسات |
| POST | `/sla/policies` | `sla.manage` | إنشاء |
| PATCH | `/sla/policies/:id` | `sla.manage` | تعديل (يعيد حساب المفتوح) |
| DELETE | `/sla/policies/:id` | `sla.manage` | تعطيل |
| GET/PUT | `/sla/policies/:id/business-hours` | `sla.manage` | تقويم العمل |
| GET/POST | `/sla/policies/:id/holidays` | `sla.manage` | الإجازات |
| DELETE | `/sla/policies/:id/holidays/:holidayId` | `sla.manage` | حذف إجازة |
| GET | `/sla/breaches` | `sla.view` | التجاوزات ✅ منفذ |
| POST | `/customers/:id/portal/invite` | `customers.update` | دعوة العميل لحساب بوابة حقيقي (D-10) ✅ منفذ |
| POST | `/portal/accept` | عام | تعيين كلمة السر من لينك الدعوة، مرة واحدة ✅ منفذ |
| POST | `/portal/login` | عام | دخول العميل، توكن بصلاحية `scope=portal` + `customer` ✅ منفذ |
| POST | `/portal/password-reset` | عام | طلب لينك استعادة كلمة السر (نفس الرد سواء الإيميل له حساب أو لا) ✅ منفذ |
| POST | `/portal/password-reset/confirm` | عام | تعيين كلمة سر جديدة بالتوكن، مرة واحدة، وبيبطّل الجلسات القديمة ✅ منفذ |
| GET | `/portal/me` | جلسة بوابة | العميل والمؤسسة والصلاحيات ✅ منفذ |
| POST | `/portal/logout` | جلسة بوابة | إنهاء الجلسة ✅ منفذ |
| GET | `/portal/tickets` | `portal.tickets.view.own` | تذاكر العميل نفسه ✅ منفذ |
| POST | `/portal/tickets` | `portal.tickets.create` | فتح تذكرة من البوابة ✅ منفذ |
| GET | `/portal/tickets/:id` | `portal.tickets.view.own` | التذكرة + المحادثة العامة فقط ✅ منفذ |
| POST | `/portal/tickets/:id/messages` | `portal.tickets.reply` | رد العميل ✅ منفذ |
| POST | `/sla/sweep` | `tickets.update` | تشغيل المسح فورًا (نفس اللي الـWorker هيعمله) ✅ منفذ |
| GET | `/sla/sweep/status` | `sla.view` | آخر دورة مسح بأرقامها + القفل + مكان الاستكمال + `usageCursor` و`usageOrganizations`/`usageNotices` لفحص حدود الخطط اللي بيشتغل في نفس الـpass ✅ منفذ |
| GET | `/knowledge/articles` | `knowledge.view` | المقالات |
| POST | `/knowledge/articles` | `knowledge.create` | إنشاء |
| GET | `/knowledge/articles/:id` | `knowledge.view` | تفاصيل + ترجمات |
| PATCH | `/knowledge/articles/:id` | `knowledge.update` | تعديل |
| DELETE | `/knowledge/articles/:id` | `knowledge.delete` | حذف ناعم |
| POST | `/knowledge/articles/:id/publish` | `knowledge.publish` | نشر لغة معينة |
| GET/POST | `/knowledge/categories` | `knowledge.view` / `knowledge.create` | التصنيفات |
| POST | `/knowledge/articles/:id/feedback` | `knowledge.feedback` | تقييم مقال |

### 3.9 التقارير والفوترة والتدقيق والبحث والملفات

| Method | Path | صلاحية | الغرض |
|--------|------|--------|-------|
| GET | `/reports/overview` | `reports.view` | KPI + رسوم |
| GET | `/reports/tickets/export.csv` | `reports.export` | تقرير التذاكر كـCSV: صف `ALL` بالإجمالي ثم صف لكل يوم فيه نشاط. UTF-8 بـBOM وCRLF عشان Excel يقرا العربي صح ✅ منفذ |
| GET | `/reports/sla/export.csv` | `reports.export` | تقرير الـSLA كـCSV: صف `ALL` بالإجمالي ثم صف لكل أولوية ✅ منفذ |
| GET | `/reports/tickets` | `reports.view` | تقرير التذاكر |
| GET | `/reports/agents` | `reports.view` | أداء الوكلاء |
| GET | `/reports/sla` | `reports.view` | التزام SLA |
| GET | `/reports/customers` | `reports.view` | تقرير العملاء |
| GET | `/reports/departments` | `reports.view` | تقرير الأقسام |
| POST | `/reports/exports` | `reports.export` | طلب تصدير (Job) |
| GET | `/reports/exports/:id` | `reports.export` | حالة/رابط التصدير |
| GET | `/billing/plans` | `billing.view` | الخطط |
| GET | `/billing/subscription` | `billing.view` | الاشتراك الحالي |
| POST | `/billing/subscribe` | `billing.manage` | اشتراك |
| POST | `/billing/upgrade` | `billing.manage` | ترقية |
| POST | `/billing/downgrade` | `billing.manage` | تخفيض |
| POST | `/billing/cancel` | `billing.manage` | إلغاء |
| GET | `/billing/invoices` | `billing.view` | الفواتير |
| GET | `/billing/invoices/:id/pdf` | `billing.view` | PDF (متولّد على السيرفر بخط عربي مضمّن، بيتحفظ مرة ويتقدّم بعدها؛ اللغة من `Accept-Language`) |
| POST | `/billing/simulate-payment` | `billing.manage` | محاكاة دفع (موضحة كمحاكاة) |
| POST | `/webhooks/payments/:provider` | توقيع | Webhook |
| GET | `/audit-logs` | `audit_logs.view` | السجل |
| GET | `/audit-logs/export` | `audit_logs.view` | تصدير |
| GET | `/search` | مصادقة | بحث شامل واعٍ بالصلاحيات |
| POST | `/files` | `files.upload` | رفع |
| GET | `/files/:id` | مصادقة + ملكية | بيانات وصفية |
| GET | `/files/:id/url` | مصادقة + ملكية | رابط موقع |
| DELETE | `/files/:id` | `files.delete` | حذف ناعم |
| GET | `/health` `/health/live` `/health/ready` | — | فحص الصحة |

### 3.10 المنصة (Super Admin) والبوابة

| Method | Path | صلاحية | الغرض |
|--------|------|--------|-------|
| GET | `/platform/metrics` | `platform.metrics.view` | مؤشرات المنصة |
| GET | `/platform/organizations` | `platform.organizations.view` | الشركات |
| GET | `/platform/organizations/:id` | `platform.organizations.view` | التفاصيل + الاستهلاك |
| POST | `/platform/organizations/:id/suspend` | `platform.organizations.manage` | إيقاف |
| POST | `/platform/organizations/:id/reactivate` | `platform.organizations.manage` | إعادة تفعيل |
| GET/POST/PATCH | `/platform/plans` `/platform/plans/:id` | `platform.plans.manage` | الخطط |
| GET/PATCH | `/platform/settings` | `platform.settings.manage` | إعدادات المنصة |
| GET | `/settings` | `settings.view` | إعدادات المؤسسة المنفذة فعلًا (`csatEnabled`) ✅ منفذ |
| PATCH | `/settings` | `settings.manage` | تعديل إعداد مؤسسة ✅ منفذ |
| GET | `/platform/audit-logs` | `platform.audit.view` | تدقيق المنصة |
**مسارات المنصة (١١ ديسمبر ٢٠٢٦، منفذة):** `POST /platform/auth/login`، `GET /platform/metrics`،
`GET /platform/organizations`، `GET /platform/organizations/:id`،
`POST /platform/organizations/:id/suspend`، `POST /platform/organizations/:id/reactivate`،
`GET /platform/plans`، `POST /platform/plans`، `PATCH /platform/plans/:id`،
`GET /platform/audit-logs`، `GET /platform/audit-logs/actions`،
`GET /platform/settings`، `PATCH /platform/settings`.
كل مسارات الجدول فوق بقت منفذة ما عدا الشاشات. الشكل المتفق عليه مع قواعد docs/04 (T-21) وdocs/05 (§2.13):

- **جلسة منفصلة:** `POST /platform/auth/login` بيمنح access token بـ`scope: 'platform'`، من غير
  `org` ولا `mem`. صف الجلسة في `user_sessions` بيتسجل بـ`organization_id = NULL` (العمود nullable
  أصلًا، وسياسة RLS بتقبل الصف لأن `user_id = app.user_id`). التوكن ده مرفوض على أي مسار شركة
  (`PLATFORM_SESSION_ON_TEAM_ROUTE`)، وتوكن الشركة مرفوض على مسار المنصة — ISO-16.
- **الصلاحيات:** `PLATFORM_PERMISSIONS` الستة بتتاح لمستخدم واحد بس شرطه `users.is_platform_admin = true`،
  لأن أي دور جوّه شركة ممنوع عليه `platform.*` (ADM-07). كل مسار لسه بيعلن مفتاحه، فلو بقى فيه
  مستويات إدارة بعدين التغيير سطر واحد.
- **الوصول للبيانات:** `PlatformPrismaService` جوّه `platform-admin` module بس، وهو اللي بيملك
  الكلاينت الخام و`withOrganization(id)` للكتابة جوه نطاق الشركة المستهدفة.
- **التدقيق:** كل عملية كتابة (إيقاف/إعادة تفعيل) بتتسجل مرتين: في سجل تدقيق الشركة المستهدفة
  (`organization.suspended` / `organization.reactivated`) فالأثر بيبان للشركة نفسها، وفي
  `platform_audit_logs` مع تغييرات الخطط (`plan.created` / `plan.updated`) اللي مالهاش شركة واحدة.
- **بيانات الاختبار والخطط الموقوفة (١١ ديسمبر ٢٠٢٦):** `GET /platform/organizations` بيرجّع
  الشركات الحقيقية بس؛ شركات الاختبار (`organizations.is_test = true`) مستبعدة افتراضيًا وبتظهر
  بـ`?includeTest=true` من مفتاح «إظهار مؤسسات الاختبار» في الشاشة. `GET /platform/plans` بيستبعد
  الخطط الموقوفة افتراضيًا (`isActive = false`) وبتظهر بـ`?includeInactive=true`. أعداد الشركات في
  شاشة الخطط ومؤشرات `/platform/metrics` بتتحسب من الشركات غير الاختبارية بس، وكل عدد جوه شركة
  (أعضاء/عملاء/تذاكر/فواتير) بيتقرأ عبر `withOrganization` لأن جداول الشركة محمية بـRLS.
- **عمود التغيير في سجل المنصة:** الشاشة بتترجم `before`/`after` لجملة عربية قصيرة لكل عملية
  (إيقاف/إعادة تفعيل/خطة/إعدادات) وبتحل الحقول الكائنية (`securityPolicy`، `mailSettings`) مستوى
  واحد بأسماء عربية للقيم اللي اتغيرت، من غير ما تطبع jsonb خام.
- **قفل الدخول:** `POST /platform/auth/login` عليه نفس قاعدة دخول الفريق — ٥ كلمات مرور غلط تقفل
  الحساب ١٥ دقيقة. كلمة المرور الصح من حساب مش مدير منصة بترفض من غير ما تزوّد عدّاد القفل،
  فمستخدم عادي بيدخل غلط على مسار المنصة ما بيتقفلش حسابه في شركته.
- **الإعدادات:** `platform_settings` صف واحد فيه `default_locale`, `default_theme`,
  `maintenance_mode`, `maintenance_note`, `security_policy` (jsonb), `mail_settings` (jsonb),
  `updated_by`. الحقول الـjsonb بتتدمج مش بتستبدل: طلب بيغيّر حقل واحد بيسيب الباقي. ومؤسسة جديدة
  بتاخد `default_locale` و`default_theme` من الإعدادات وقت التسجيل (`auth.service.register`).
- **حدود الخطة بتتقرأ لايف:** `PATCH /platform/plans/:id` بيغيّر اللي كل المؤسسات على الخطة مسموح
  تعمله من الطلب اللي بعده، عشان كده قبل/بعد بيتسجلوا في سجل المنصة.
- **الواجهة:** مفيش شاشة منصة في السلايس دي؛ الشاشات محتاجة مراجعة تصميم من عمر الأول.
- **الإيقاف:** بيحوّل حالة الشركة لـ`suspended` وبيقطع كل جلساتها الحالية (`user_sessions`)،
  فالوصول بيقف فورًا من غير ما حد يستنى انتهاء التوكن.
- **التوكن:** جلسة المنصة من غير refresh token عن قصد (15 دقيقة وتنتهي) — مفيش شاشة لسه تحتاج دوران.
- **الاختبارات:** `test/platform-admin.e2e-spec.ts` بيغطي الفصل بين النطاقين في الاتجاهين، القائمة
  والتفاصيل، الإيقاف وإعادة التفعيل، والأثر في سجل تدقيق الشركة.
- **أول مدير منصة (تشغيلي):** مفيش واجهة بتمنح الفلاج، وده مقصود — أول حساب بيتعمل بأمر واحد
  على قاعدة البيانات: `UPDATE users SET is_platform_admin = true WHERE email = '<email>';`
  الحساب لازم يكون بريده متأكد (`email_verified_at` مش null)، وإلا الدخول بيرجع `INVALID_CREDENTIALS`
  زي أي بيانات غلط. في التشغيل الحقيقي: تسجّل حساب، تأكد البريد من الرابط، وبعدها تحوّله platform admin.
  وبعد كده كل إضافة أو سحب للصلاحية بيتم بنفس الأمر المسجل، ومبيتاحش من التطبيق خالص.

| GET | `/portal/tickets` | `portal.tickets.view.own` | تذاكري |
| POST | `/portal/tickets` | `portal.tickets.create` | تذكرة جديدة |
| GET | `/portal/tickets/:id` | `portal.tickets.view.own` | التفاصيل (بدون داخلي) |
| POST | `/portal/tickets/:id/replies` | `portal.tickets.reply` | رد |
| GET | `/portal/tickets/:id/rating` | `portal.tickets.view.own` | حالة التقييم: موجود/متاح/تم ✅ منفذ |
| POST | `/portal/tickets/:id/rate` | `portal.csat.submit` | تقييم ١..٥ مع تعليق اختياري، مرة واحدة ✅ منفذ |
| GET | `/portal/conversations` | `portal.conversations.view.own` | محادثاتي |
| GET | `/portal/knowledge` | `portal.knowledge.view` | المقالات |
| PATCH | `/portal/profile` | `portal.profile.manage` | بياناتي |

**الإجمالي:** ١٥٠ مسارًا تقريبًا. PART 27 ذكرت ٤٥ كمرجع، والباقي مشتق من الوظائف المطلوبة في الأجزاء التانية (زي bulk، الفلاتر المحفوظة، الجلسات، الاستهلاك).

---

## 4. عقد الـWebSocket

**الاتصال:** `io("/realtime", { auth: { token } })`. التوكن يُتحقق منه قبل الانضمام لأي غرفة، وأي فشل = قطع فوري.

### 4.1 من العميل للسيرفر

| الحدث | الحمولة | الرد (Ack) |
|-------|---------|-------------|
| `conversation:join` | `{ conversationId }` | `{ ok, lastEventId }` أو `{ ok:false, code }` |
| `conversation:leave` | `{ conversationId }` | `{ ok }` |
| `message:send` | `{ conversationId, clientMessageId, body, attachmentIds[] }` | `{ ok, message }` بعد الحفظ |
| `message:read` | `{ conversationId, lastMessageId }` | `{ ok }` |
| `typing:start` / `typing:stop` | `{ conversationId }` | — |
| `presence:ping` | `{}` | `{ online: [...] }` |

### 4.2 من السيرفر للعميل

| الحدث | الغرفة | الحمولة |
|-------|--------|---------|
| `message:new` | `conv:{id}` | الرسالة كاملة + `eventId` |
| `message:read` | `conv:{id}` | `{ userId, lastMessageId }` |
| `typing` | `conv:{id}` | `{ userId, isTyping }` |
| `presence` | `org:{id}` | `{ userId, status }` |
| `ticket:updated` | `org:{id}` | `{ ticketId, changes }` |
| `notification:new` | `user:{id}` | الإشعار |
| `sla:warning` | `org:{id}` | `{ ticketId, remainingSeconds }` |

**قواعد:** كل حدث له `eventId` متزايد لكل محادثة (لإعادة الاتصال)، وممنوع بث بيانات كيان لمستخدم مش منضم لغرفته، وأي حدث بيحمل `organizationId` لازم يطابق غرفة الشركة.

---

## 5. الـWebhooks (الدفع)

```
POST /api/v1/webhooks/payments/:provider
Headers: X-Signature: t=<ts>,v1=<hmac_sha256(ts + "." + rawBody, secret)>
```

| البند | القرار |
|-------|--------|
| التحقق | توقيع HMAC على الـbody الخام + نافذة زمنية ٥ دقائق |
| الرد | 200 فورًا بعد التسجيل، والمعالجة في Queue |
| التكرار | `unique(provider, provider_ref)` + `idempotency_key` |
| المصدر | ممنوع اعتبار الدفع ناجحًا من رد الواجهة (BIL-14) |
| الأحداث | `payment.succeeded`, `payment.failed`, `payment.refunded`, `subscription.renewed` |
| الحالة الآن | محاكاة: مسار `POST /billing/simulate-payment` بيولّد نفس الحدث داخليًا بنفس العقد |

---

## 6. Swagger

- كل مسار له `summary`, `description`, `tags`, `security`, و`request/response` schema مولّدة من نفس Zod DTOs.
- أمثلة (Examples) لكل مسار بالعربي والإنجليزي للرسائل.
- تصدير `openapi.json` في CI، ومقارنة التغييرات (كسر عقد = فشل).
- صفحة `/api/docs` مقفولة في الإنتاج إلا لحساب منصة.

---

## 7. قرارات API مفتوحة

| # | النقطة | المقترح | تحتاج موافقة؟ |
|---|--------|---------|----------------|
| APIQ-01 | REST ولا GraphQL للموبايل | REST | ❌ |
| APIQ-02 | Pagination رقم صفحات ولا Cursor للرسائل | صفحات للقوائم، Cursor للرسائل | ❌ |
| APIQ-03 | إتاحة API عامة (Public API للعملاء) | لاحقًا، خارج النسخة الأولى | ✅ |
| APIQ-04 | إصدار v2 عند تغيير كاسر | نعم، مع دعم v1 لـ٦ أشهر | ❌ |

---

**سجل التدقيق (١١ ديسمبر ٢٠٢٦):** `GET /audit-logs` (`audit_logs.view`) بيرجّع السجل الأحدث
الأول بفلاتر `action`, `entityType`, `entityId`, `actorUserId`, `from`, `to`, `limit`, `offset`
ومعاه `total`، و`GET /audit-logs/actions` بيرجّع العمليات الموجودة فعلًا في المؤسسة عشان الفلتر
ما يعرضش اختيارات فاضية. الكتابة في `AuditService.record` من تذاكر (حالة/أولوية/إسناد)، عملاء
(إنشاء/تعديل/تعطيل)، أعضاء (دور/حالة)، أدوار (إنشاء)، وسياسات SLA (تعديل)، والاشتراك
(`subscription.started`, `subscription.upgraded`, `subscription.downgraded`,
`subscription.canceled`, `subscription.cancel_scheduled` — بالخطة قبل وبعد)؛ والكتابة مش بتفشّل
الطلب اللي سببها — لو الجدول وقع بيتسجل تحذير والطلب بيكمل.

## 5. حالة التنفيذ (٩–١٠ ديسمبر ٢٠٢٦)

الجزء الأول من عقد الـWebSocket منفذ في `apps/api/src/gateways/realtime.gateway.ts`:
`conversation:join`, `conversation:leave`, `message:send`, `message:read`, `typing:start`,
`typing:stop`, `presence:ping`، والأحداث `message:new`, `message:read`, `typing`, `presence`
و`conversation:updated`.

قواعد التنفيذ اللي اتبنت واتغطت باختبارات في `test/realtime.e2e-spec.ts`:
- السوكت بيتحقق بنفس مسار الطلب (`AccessContextService`): جلسة حية، عضوية نشطة، مؤسسة نشطة، وصلاحيات مقروءة من نفس الجداول.
- كل handler بيشتغل جوه سياق الشركة بتاع السوكت، فمحادثة مؤسسة تانية بترجع `CONVERSATION_NOT_FOUND` عند الانضمام.
- `message:send` بيمر على نفس خدمة المحادثات، فإعادة الإرسال بنفس `clientMessageId` بعد إعادة الاتصال بترجع الرسالة المحفوظة وما بتبثش حدث جديد.
- `typing` بيحمل اسم العضو (`userName`) عشان المؤشر يعرض اسم حقيقي.

**منفذ (١٠ ديسمبر ٢٠٢٦):** `ticket:updated` و`sla:warning` بقوا بينبعتوا من محرّك SLA
(`apps/api/src/modules/sla/sla-sweep.service.ts`) لغرفة المؤسسة لما حالة الاستحقاق تتغير.
المحرّك بيشتغل من الـscheduler الدوري جوه الـAPI (قفل Redis + سقف زمني + كورسور + سجل آخر تشغيل)، و`POST /sla/sweep` بيشغّل نفس الدورة على الطلب. الـworker المستقل لسه مش متوصل.

**جلسة البوابة (١٠ ديسمبر ٢٠٢٦):** التوكن بقى بيحمل `scope` (`team` أو `portal`) و`customer` للعميل.
`JwtAuthGuard` بيرفض الاتجاهين: جلسة عميل على مسار فريق بـ`PORTAL_SESSION_ON_TEAM_ROUTE`، وجلسة
فريق على مسار بوابة بـ`TEAM_SESSION_ON_PORTAL_ROUTE`. سياق الطلب بقى بيحمل `customerId`، والـtransaction
بيثبت `app.customer_id`، فسياسات RLS التقييدية بتقفل الصفوف على العميل نفسه كطبقة تانية.
صلاحيات العميل بتيجي من دور `portal_customer` بتاع المؤسسة، ومفيش عضوية خالص.

**أولوية التذكرة (١١ ديسمبر ٢٠٢٦):** `PATCH /tickets/:id/priority` بقى منفّذ (`tickets.update`،
جسم `{ priority, version }`): بيحدّث الأولوية، بيسجل `priority_changed` في سجل نشاط التذكرة،
وبيعيد حساب الاستحقاقين من وقت الإنشاء بالسياسة الجديدة. تعارض `version` بيرجع `TICKET_CONFLICT`.

**محرّك SLA (١٠ ديسمبر ٢٠٢٦):** الحالة بتتحسب في `sla-state.ts` (دالة نقية: ok / at_risk /
breached / met، و`at_risk` في آخر ٦٠ دقيقة)، والمسح بيكتب صف التجاوز مرة واحدة لكل نوع
(`unique(ticket_id, breach_type)`) فالمسح التاني ما بيكتبش حاجة. الاستحقاق بيتبع التذكرة:
أول رد عمومي بيوقف عدّاد أول رد، الحل/الإغلاق بيخليها `met`، إعادة الفتح بترجّعها للتقييم،
و`pending` بيوقف العدّاد لو `pause_on_pending` مفعّل والوقت الموقوف بيتضاف على الاستحقاقين عند
الاستئناف (SLA-T04/T05). ساعات العمل لسه بتعد كل دقيقة، والـWorker الدوري لسه مش متوصل.

**تعدد النسخ (١٠ ديسمبر ٢٠٢٦):** الغرف والحضور بقت مشتركة عبر Redis بـ`@socket.io/redis-adapter`،
وحضور العضو بقى مجموعة `socketId` في Redis (`nexadesk:presence:user:{org}:{user}`) ومجموعة أعضاء
في المؤسسة (`nexadesk:presence:org:{org}`)، مش Map جوه العملية. المفاتيح بتنتهي بعد ١٢ ساعة
وبتتجدد مع كل `presence:ping`، فنسخة وقعت مش بتسيب عضو "متصل" للأبد. الإثبات بنسختين شغالين:
`apps/api/scripts/cross-instance-proof.mjs` بيفتح سوكت على نسخة ويكتب الرسالة عبر النسخة التانية.

كمان `message:new` و`conversation:updated` بقوا بيتنشروا من خدمة المحادثات مش من handler السوكت،
فالرسالة المكتوبة عبر REST بتوصل للشاشات المفتوحة كمان؛ قبل التعديل كانت بتتحفظ في صمت.

**الإشعارات (١٠ ديسمبر ٢٠٢٦):** `GET /notifications`, `GET /notifications/unread-count`,
`PATCH /notifications/:id/read`, `POST /notifications/read-all`, `DELETE /notifications/:id` منفذة.
الراوتس دي محتاجة جلسة بس مش صلاحية محددة (`@RequireAuth`)، لأن كل استعلام مقيد بالمستلم نفسه
والسياسة على مستوى قاعدة البيانات بتكرر القيد. إنشاء الإشعار بيحصل جوه إرسال رسالة المحادثة،
والبث بيتم على غرفة المستخدم `user:{id}` بحدث `notification:new`.
