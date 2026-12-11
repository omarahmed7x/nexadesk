# 03 — تصميم قاعدة البيانات والـERD

**المصدر:** PART 25 (الجداول المطلوبة وقواعد قاعدة البيانات)، PART 8 (العزل)، PART 12/14/16/20 (القواعد اللي بتفرضها البيانات).
**الهدف:** ٥٧ جدولًا، كل واحد بمفاتيحه وعلاقاته وسياسة حذفه وفهرسه، جاهزة للنقل لـ`schema.prisma` في Phase 1 من غير قرارات جديدة.

---

## 1. الاتفاقيات (Conventions)

| البند | القرار | السبب |
|-------|--------|-------|
| أسماء الجداول والأعمدة | `snake_case` جمع (`tickets`, `created_at`) مع `@@map`/`@map` في Prisma | قراءة SQL مباشرة أسهل في التقارير والدعم |
| المفتاح الأساسي | `id uuid` — UUIDv7 (زمني) | فريد عالميًا، وما بيكشف عدد السجلات زي التسلسل الرقمي |
| المفاتيح الخارجية | `xxx_id uuid` بنفس نوع المرجع | يمنع أخطاء النوع |
| التوقيت | `created_at`, `updated_at` بـ`timestamptz`، والتخزين UTC | PART 4.5: ممنوع تخزين تاريخ نصي مترجم |
| الحذف الناعم | `deleted_at timestamptz NULL` على الكيانات اللي PART 25 بيمنع فقدانها | استرجاع + سلامة مراجع |
| الحالة | `enum` في PostgreSQL (Prisma enum) مش نص حر | يمنع قيم غريبة |
| البريد | `citext` | يمنع تكرار `Omar@x.com` و`omar@x.com` |
| الفلوس | `numeric(12,2)` + `currency char(3)` | دقة حسابية بدون أخطاء الفاصلة العائمة |
| النِسب | `numeric(5,2)` (٠.٠٠ – ١٠٠.٠٠) | نفس السبب |
| المحتوى الطويل | `text` (مش `varchar`) | لا حد اصطناعي |
| بيانات مرنة | `jsonb` (إعدادات، Feature Flags، Snapshot) | مرونة بدون جداول ميتة |
| البحث | عمود `tsvector` مولّد + فهرس GIN | PART 24 |
| الترقيم للعرض | `ticket_number text` فريد داخل الشركة | رقم بشري مقروء، الـUUID للربط |
| المفتاح المركب | `@@unique([organization_id, ...])` | القيد لازم يكون داخل الشركة، مش عالمي |
| الفهرسة | كل فهرس على جدول شركة يبدأ بـ`organization_id` | الاستعلامات كلها مقيدة بالشركة |

---

## 2. استراتيجية عمود تعدد الشركات

### 2.1 التصنيف

| النوع | الجداول | `organization_id` |
|-------|---------|--------------------|
| **جداول المنصة (Global)** | `platform_settings`, `subscription_plans`, `plan_features`, `permissions`, `users` | ❌ لا يوجد |
| **جداول الشركة (Tenant)** | كل الجداول التشغيلية: العملاء، الأقسام، التذاكر، الرسائل، الملفات، التقارير، التدقيق، الاشتراك، الأدوار المخصصة | ✅ إجباري `NOT NULL` |
| **جداول مشتركة بمرجع** | `memberships`, `invitations`, `roles` | ✅ إجباري (الدور داخل شركة) |
| **جداول مرتبطة بكيان** | `ticket_messages`, `ticket_activities`, `conversation_messages` | ✅ موجود رغم إمكانية استنتاجه من الأب |

**ليه بنكرر `organization_id` في الجداول الابنة رغم إن الأب فيه؟**
عشان الاستعلام المباشر على الجدول الابنة يبقى محمي بنفسه، والـRLS يبقى سهل، والفهرس المركب يبقى مفيد. التكرار هنا مش Denormalization للتسريع، ده حماية.

### 2.2 القيود المركبة

كل قيد فريد على كيان شركة لازم يشمل الشركة:

| الكيان | القيد |
|--------|-------|
| `departments` | `(organization_id, name)` فريد |
| `customers` | `(organization_id, email)` فريد لو البريد موجود |
| `tickets` | `(organization_id, ticket_number)` فريد |
| `ticket_categories` | `(organization_id, name)` فريد |
| `ticket_tags` | `(organization_id, name)` فريد |
| `sla_policies` | `(organization_id, priority)` فريد (سياسة واحدة لكل أولوية) |
| `knowledge_articles` | `(organization_id, slug)` فريد |
| `knowledge_categories` | `(organization_id, slug)` فريد |
| `roles` | `(organization_id, key)` فريد — الأدوار الافتراضية `key` ثابت |
| `customer_satisfaction` | `(ticket_id)` فريد — تقييم واحد لكل تذكرة |
| `saved_filters` | `(organization_id, user_id, name)` فريد |

### 2.3 العلاقة الأساسية للعزل

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ MEMBERSHIPS : "members"
    ORGANIZATIONS ||--|| ORGANIZATION_SETTINGS : "settings"
    ORGANIZATIONS ||--o{ ROLES : "custom roles"
    ORGANIZATIONS ||--o{ DEPARTMENTS : "departments"
    ORGANIZATIONS ||--o{ CUSTOMERS : "customers"
    ORGANIZATIONS ||--o{ TICKETS : "tickets"
    ORGANIZATIONS ||--o{ CONVERSATIONS : "conversations"
    ORGANIZATIONS ||--o{ SLA_POLICIES : "sla"
    ORGANIZATIONS ||--o{ KNOWLEDGE_ARTICLES : "kb"
    ORGANIZATIONS ||--o{ STORED_FILES : "files"
    ORGANIZATIONS ||--o{ AUDIT_LOGS : "audit"
    ORGANIZATIONS ||--o{ SUBSCRIPTIONS : "subscription"
    USERS ||--o{ MEMBERSHIPS : "belongs to"
    ROLES ||--o{ MEMBERSHIPS : "assigned"
    ROLES ||--o{ ROLE_PERMISSIONS : "grants"
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : "granted in"
```

كل علاقة فوق بينها وبين الشركة مسار واحد: أي صف في أي جدول tenant ليه `organization_id` بيوصل لنفس الشركة. لو صفين في نفس العلاقة اختلفوا في `organization_id`، ده خطأ بيانات ولازم يمنع بقيد مركب (Composite FK).

**قيد مركب لحماية العبور بين الشركات:**

```sql
-- بدل FK على id لوحده، FK على (id, organization_id)
ALTER TABLE tickets
  ADD CONSTRAINT fk_tickets_customer
  FOREIGN KEY (customer_id, organization_id)
  REFERENCES customers (id, organization_id);

-- ويحتاج فهرس فريد على العمودين في الجدول الأب
ALTER TABLE customers ADD CONSTRAINT uq_customers_id_org UNIQUE (id, organization_id);
```

ده أقوى من التحقق في الكود: قاعدة البيانات نفسها ما تقدرش تربط تذكرة عميل من شركة تانية.

---

## 3. ERD — المخطط الكامل

مقسّم خمسة أجزاء عشان يُقرأ. الجزء الأول (فوق) للعزل، واللي جاي بقية النطاقات.

### 3.1 الهوية والصلاحيات

```mermaid
erDiagram
    USERS ||--o{ MEMBERSHIPS : has
    USERS ||--o{ USER_SESSIONS : owns
    USERS ||--o{ PASSWORD_RESET_TOKENS : requests
    USERS ||--o{ EMAIL_VERIFICATION_TOKENS : verifies
    USERS ||--o{ NOTIFICATION_PREFERENCES : configures
    USERS ||--o{ NOTIFICATIONS : receives
    MEMBERSHIPS }o--|| ROLES : holds
    MEMBERSHIPS ||--o{ DEPARTMENT_MEMBERS : "assigned to"
    DEPARTMENTS ||--o{ DEPARTMENT_MEMBERS : includes
    ROLES ||--o{ ROLE_PERMISSIONS : grants
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : "in"
    ORGANIZATIONS ||--o{ INVITATIONS : sends
    USERS ||--o{ AUDIT_LOGS : performs
```

### 3.2 الدعم: التذاكر

```mermaid
erDiagram
    TICKETS ||--o{ TICKET_MESSAGES : contains
    TICKETS ||--o{ TICKET_ATTACHMENTS : has
    TICKETS ||--o{ TICKET_ACTIVITIES : logs
    TICKETS }o--|| CUSTOMERS : "raised by"
    TICKETS }o--|| DEPARTMENTS : routed
    TICKETS }o--|| TICKET_CATEGORIES : classified
    TICKETS }o--|| MEMBERSHIPS : "assigned to"
    TICKETS ||--o{ TICKET_TAG_LINKS : tagged
    TICKET_TAGS ||--o{ TICKET_TAG_LINKS : "used in"
    TICKETS ||--|| SLA_TRACKING : tracked
    TICKETS ||--o{ SLA_BREACHES : breaches
    TICKETS ||--|| CUSTOMER_SATISFACTION : rated
    TICKETS ||--o{ CONVERSATIONS : "linked chat"
    CUSTOMERS ||--o{ CUSTOMER_NOTES : notes
    CUSTOMERS ||--o{ TICKETS : raises
```

### 3.3 المحادثات والملفات

```mermaid
erDiagram
    CONVERSATIONS ||--o{ CONVERSATION_PARTICIPANTS : includes
    CONVERSATIONS ||--o{ CONVERSATION_MESSAGES : contains
    CONVERSATIONS ||--o{ CONVERSATION_READ_STATES : "read state"
    CONVERSATION_MESSAGES ||--o{ MESSAGE_ATTACHMENTS : carries
    TICKET_MESSAGES ||--o{ TICKET_ATTACHMENTS : carries
    STORED_FILES ||--o{ TICKET_ATTACHMENTS : "stored as"
    STORED_FILES ||--o{ MESSAGE_ATTACHMENTS : "stored as"
    STORED_FILES ||--o{ KNOWLEDGE_ARTICLES : "cover image"
    STORED_FILES }o--|| ORGANIZATIONS : isolated
    CONVERSATION_PARTICIPANTS }o--|| USERS : "staff member"
    CONVERSATION_PARTICIPANTS }o--|| CUSTOMERS : "customer"
```

### 3.4 SLA وقاعدة المعرفة

```mermaid
erDiagram
    SLA_POLICIES ||--o{ BUSINESS_HOURS : "calendar"
    SLA_POLICIES ||--o{ HOLIDAYS : "exceptions"
    SLA_POLICIES ||--o{ SLA_TRACKING : "applies to"
    SLA_POLICIES ||--o{ SLA_BREACHES : "measured by"
    KNOWLEDGE_CATEGORIES ||--o{ KNOWLEDGE_ARTICLES : groups
    KNOWLEDGE_CATEGORIES ||--o{ KNOWLEDGE_CATEGORIES : "sub category"
    KNOWLEDGE_ARTICLES ||--o{ ARTICLE_TRANSLATIONS : translated
    KNOWLEDGE_ARTICLES ||--o{ ARTICLE_FEEDBACK : rated
    KNOWLEDGE_ARTICLES ||--o{ KNOWLEDGE_ARTICLE_TAGS : tagged
    KNOWLEDGE_TAGS ||--o{ KNOWLEDGE_ARTICLE_TAGS : "used in"
```

### 3.5 المنصة والفوترة والتدقيق

```mermaid
erDiagram
    SUBSCRIPTION_PLANS ||--o{ PLAN_FEATURES : defines
    SUBSCRIPTION_PLANS ||--o{ SUBSCRIPTIONS : "sold as"
    ORGANIZATIONS ||--o{ SUBSCRIPTIONS : subscribes
    SUBSCRIPTIONS ||--o{ SUBSCRIPTION_EVENTS : history
    SUBSCRIPTIONS ||--o{ INVOICES : bills
    INVOICES ||--o{ INVOICE_LINE_ITEMS : contains
    INVOICES ||--o{ PAYMENT_TRANSACTIONS : "paid by"
    ORGANIZATIONS ||--o{ REPORT_EXPORTS : exports
    ORGANIZATIONS ||--o{ OUTBOX_EVENTS : emits
    USERS ||--o{ SAVED_FILTERS : saves
    PLATFORM_SETTINGS ||--|| ORGANIZATIONS : "applies globally"
```

---

## 4. تصميم الجداول الكامل

**قراءة الجدول:** "الحقول الأساسية" هي الأعمدة المميزة؛ كل جدول فيه زيادة `id`، `created_at`، `updated_at`. `deleted_at` مذكور صريح في الجداول اللي فيها حذف ناعم.

### 4.1 المنصة (Platform) — ٩ جداول

| الجدول | الحقول الأساسية | المفاتيح والقيود | الفهارس | العلاقات وسياسة الحذف | الاحتفاظ |
|--------|------------------|-------------------|---------|------------------------|----------|
| `platform_settings` | `default_locale`, `default_theme`, `security_policy jsonb`, `mail_settings jsonb`, `maintenance_mode`, `maintenance_message`, `updated_by` | صف واحد: `unique(singleton)` = `true` | — | `updated_by → users` SET NULL | دائم + مُدقَّق |
| `organizations` | `name`, `slug`, `status`, `owner_user_id`, `suspended_at`, `suspended_reason`, `archived_at`, `deleted_at`, `is_test` | `unique(slug)` | `(status)`, `(created_at)`, `(is_test)` | `owner_user_id → users` RESTRICT. حذف: ممنوع نهائي — أرشفة فقط | دائم |
| `subscription_plans` | `key`, `name`, `description`, `monthly_price`, `annual_price`, `currency`, `max_users`, `max_customers`, `max_tickets_per_month`, `storage_limit_mb`, `is_active`, `sort_order` | `unique(key)` | `(is_active, sort_order)` | تُعطّل بـ`is_active`، ممنوع حذفها (مراجعها اشتراكات) | دائم |
| `plan_features` ✚ | `plan_id`, `feature_key`, `is_enabled`, `limit_value` | `unique(plan_id, feature_key)` | `(feature_key)` | `plan_id → subscription_plans` CASCADE | دائم |
| `subscriptions` | `organization_id`, `plan_id`, `status`, `billing_cycle`, `started_at`, `current_period_start`, `current_period_end`, `trial_ends_at`, `canceled_at`, `cancel_at_period_end`, `seats`, `created_by` | قيد جزئي: اشتراك نشط/تجريبي واحد لكل شركة `unique(organization_id) where status in ('trial','active')` | `(organization_id, status)`, `(status, current_period_end)` | `organization_id → organizations` RESTRICT، `plan_id` RESTRICT | دائم (تاريخ مالي) |
| `subscription_events` ✚ | `subscription_id`, `organization_id`, `event_type`, `from_status`, `to_status`, `from_plan_id`, `to_plan_id`, `actor_user_id`, `metadata jsonb` | — | `(subscription_id, created_at)`, `(organization_id, created_at)` | CASCADE من الاشتراك | دائم، Append-only |
| `invoices` | `organization_id`, `subscription_id`, `number`, `status`, `currency`, `subtotal`, `tax`, `total`, `issued_at`, `due_at`, `paid_at`, `period_start`, `period_end`, `pdf_file_id` | `unique(number)` | `(organization_id, status, issued_at desc)` | `subscription_id` RESTRICT، `pdf_file_id → stored_files` SET NULL (بيتكتب من `GET /billing/invoices/:id/pdf`، والملف في `stored_files` بـ`entity_type = 'invoice'`) | ٧ سنوات |
| `invoice_line_items` ✚ | `invoice_id`, `description`, `quantity`, `unit_price`, `amount`, `plan_id`, `period_start`, `period_end` | — | `(invoice_id)` | `invoice_id` CASCADE | ٧ سنوات |
| `usage_notices` ✚ | `organization_id`, `limit_kind`, `level`, `period_start`, `used`, `limit`, `percent`, `notified_at`, `email_sent_at`, `email_error` | `unique(organization_id, limit_kind, level, period_start)` — المفتاح ده هو منع التكرار | `(organization_id, notified_at)` | `organization_id → organizations` CASCADE | دائم (سجل تنبيهات) |
| `payment_transactions` | `organization_id`, `invoice_id`, `provider`, `provider_ref`, `status`, `amount`, `currency`, `idempotency_key`, `raw_payload jsonb`, `processed_at` | `unique(provider, provider_ref)`, `unique(idempotency_key)` | `(invoice_id)`, `(organization_id, status)` | `invoice_id` RESTRICT | ٧ سنوات |

### 4.2 الهوية والصلاحيات (Identity) — ٩ جداول

| الجدول | الحقول الأساسية | المفاتيح والقيود | الفهارس | العلاقات وسياسة الحذف | الاحتفاظ |
|--------|------------------|-------------------|---------|------------------------|----------|
| `users` | `email citext`, `email_verified_at`, `password_hash`, `full_name`, `avatar_file_id`, `phone`, `locale`, `theme`, `timezone`, `status`, `is_platform_admin`, `last_login_at`, `failed_login_count`, `locked_until`, `deleted_at` | `unique(email)` | `(status)`, `(is_platform_admin)`, `(deleted_at)` | `avatar_file_id` SET NULL. حذف: ناعم فقط. الحذف النهائي إداري مع إخفاء هوية البيانات | دائم (اسم وبيانات مالية محفوظة) |
| `memberships` | `organization_id`, `user_id`, `role_id`, `status`, `joined_at`, `invited_by`, `deleted_at` | `unique(organization_id, user_id) where deleted_at is null` | `(user_id)`, `(organization_id, role_id)`, `(organization_id, status)` | CASCADE من الشركة (لا يحدث عمليًا)، RESTRICT من المستخدم. حذف: ناعم = إزالة من الشركة | دائم |
| `invitations` | `organization_id`, `email citext`, `role_id`, `department_id`, `token_hash`, `invited_by`, `expires_at`, `accepted_at`, `revoked_at`, `status` | `unique(token_hash)`, قيد جزئي `unique(organization_id, email) where status='pending'` | `(organization_id, status)`, `(email)` | CASCADE من الشركة | ٩٠ يومًا بعد الانتهاء |
| `roles` | `organization_id` (NULL = قالب نظام)، `key`, `name`, `description`, `is_system`, `is_editable`, `created_by` | `unique(organization_id, key)` | `(organization_id)` | CASCADE من الشركة. الأدوار النظامية ما تتحذفش، تُعطّل | دائم |
| `permissions` | `key`, `resource`, `action`, `description`, `is_platform_only` | `unique(key)` | `(resource)` | كتالوج عام يُدار بالكود والميجريشن، ممنوع الحذف وقت التشغيل | دائم |
| `role_permissions` | `role_id`, `permission_id`, `granted_by`, `granted_at` | `unique(role_id, permission_id)` | `(permission_id)` | CASCADE من الدور ومن الصلاحية | دائم |
| `user_sessions` | `user_id`, `organization_id`, `refresh_token_hash`, `family_id`, `device_label`, `ip`, `user_agent`, `last_used_at`, `expires_at`, `revoked_at`, `revoked_reason` | `unique(refresh_token_hash)` | `(user_id, revoked_at)`, `(family_id)`, `(expires_at)` | CASCADE من المستخدم | تُحذف بعد ٣٠ يومًا من الانتهاء |
| `password_reset_tokens` | `user_id`, `token_hash`, `expires_at`, `used_at`, `requested_ip` | `unique(token_hash)` | `(user_id, expires_at)` | CASCADE | ٧ أيام |
| `email_verification_tokens` | `user_id`, `email`, `token_hash`, `expires_at`, `used_at` | `unique(token_hash)` | `(user_id)` | CASCADE | ٧ أيام |

### 4.3 الشركة (Organization) — ٥ جداول

| الجدول | الحقول الأساسية | المفاتيح والقيود | الفهارس | العلاقات وسياسة الحذف | الاحتفاظ |
|--------|------------------|-------------------|---------|------------------------|----------|
| `organization_settings` | `organization_id`, `company_name`, `logo_file_id`, `description`, `contact_email`, `contact_phone`, `website`, `address`, `default_locale`, `timezone`, `working_hours jsonb`, `brand_color`, `ticket_number_prefix`, `sla_pause_on_pending`, `allow_customer_signup`, `updated_by` | `unique(organization_id)` | — | CASCADE من الشركة، `logo_file_id` SET NULL | دائم |
| `departments` | `organization_id`, `name`, `description`, `manager_membership_id`, `status`, `created_by`, `deleted_at` | `unique(organization_id, name) where deleted_at is null` | `(organization_id, status)` | `manager_membership_id → memberships` SET NULL. حذف: ناعم، وممنوع لو فيه تذاكر نشطة | دائم |
| `department_members` ✚ | `organization_id`, `department_id`, `membership_id`, `is_lead` | `unique(department_id, membership_id)` | `(membership_id)` | CASCADE من القسم ومن العضوية | دائم |
| `business_hours` | `organization_id`, `sla_policy_id`, `name`, `timezone`, `weekly_schedule jsonb`, `is_default` | `unique(sla_policy_id, name)` | `(organization_id)` | CASCADE من السياسة | دائم |
| `holidays` | `organization_id`, `sla_policy_id`, `date`, `name`, `is_recurring_annual` | `unique(sla_policy_id, date)` | `(organization_id, date)` | CASCADE من السياسة | دائم |

**شكل `weekly_schedule`:**

```json
{
  "sun": { "closed": false, "ranges": [["09:00","17:00"]] },
  "mon": { "closed": false, "ranges": [["09:00","17:00"]] },
  "fri": { "closed": true,  "ranges": [] },
  "sat": { "closed": false, "ranges": [["10:00","14:00"]] }
}
```

الجدول JSONB مش `json` عشان نقدر نستعلم منه لو احتجنا، ومش جدول منفصل لكل يوم عشان عدد الصفوف ما يتضخمش بلا داعي.

### 4.4 العملاء (CRM) — جدولان

| الجدول | الحقول الأساسية | المفاتيح والقيود | الفهارس | العلاقات وسياسة الحذف | الاحتفاظ |
|--------|------------------|-------------------|---------|------------------------|----------|
| `customers` | `organization_id`, `full_name`, `email citext`, `phone`, `company_name`, `avatar_file_id`, `type`, `status`, `user_id` (حساب البوابة، اختياري), `created_by`, `deleted_at` | `unique(organization_id, email) where email is not null and deleted_at is null` | `(organization_id, status)`, GIN trigram على `full_name`, `(user_id)` | `user_id → users` SET NULL. حذف: ناعم | دائم |
| `customer_notes` | `organization_id`, `customer_id`, `author_membership_id`, `body`, `is_pinned`, `deleted_at` | — | `(customer_id, created_at desc)` | CASCADE من العميل، `author_membership_id` SET NULL | دائم |

### 4.5 الدعم (Support) — ٧ جداول

| الجدول | الحقول الأساسية | المفاتيح والقيود | الفهارس | العلاقات وسياسة الحذف | الاحتفاظ |
|--------|------------------|-------------------|---------|------------------------|----------|
| `tickets` | `organization_id`, `ticket_number`, `subject`, `description`, `customer_id`, `department_id`, `category_id`, `assigned_membership_id`, `created_by_membership_id`, `created_by_customer_id`, `priority`, `status`, `source`, `sla_policy_id`, `due_at`, `first_response_at`, `resolved_at`, `closed_at`, `reopen_count`, `last_activity_at`, `customer_last_read_at`, `version`, `deleted_at` | `unique(organization_id, ticket_number)`، FK مركب `(customer_id, organization_id)` | `(organization_id, status, last_activity_at desc)`, `(organization_id, assigned_membership_id, status)`, `(organization_id, priority, due_at)`, `(organization_id, department_id)`, `(customer_id)`, GIN على `to_tsvector(subject || ' ' || description)` | `customer_id` RESTRICT، `department_id` SET NULL، `assigned_membership_id` SET NULL، `category_id` SET NULL. حذف: ناعم + أرشفة | دائم — ممنوع الحذف النهائي |
| `ticket_messages` | `organization_id`, `ticket_id`, `author_type`, `author_membership_id`, `author_customer_id`, `message_type`, `body`, `body_html`, `is_internal`, `edited_at`, `deleted_at` | — | `(ticket_id, created_at)`, `(organization_id, is_internal)` | CASCADE من التذكرة. `author_membership_id` SET NULL | دائم |
| `ticket_attachments` | `organization_id`, `ticket_id`, `ticket_message_id`, `file_id`, `created_by_membership_id` | `unique(ticket_id, file_id)` | `(ticket_message_id)`, `(file_id)` | CASCADE من التذكرة والرسالة، `file_id` RESTRICT | دائم |
| `ticket_activities` | `organization_id`, `ticket_id`, `actor_membership_id`, `actor_customer_id`, `action`, `field`, `from_value`, `to_value`, `metadata jsonb` | — | `(ticket_id, created_at desc)`, `(organization_id, action, created_at desc)` | CASCADE من التذكرة | دائم — Append-only |
| `ticket_categories` | `organization_id`, `name`, `description`, `is_active`, `sort_order`, `deleted_at` | `unique(organization_id, name) where deleted_at is null` | `(organization_id, is_active)` | RESTRICT من التذاكر (تُعطّل بدل الحذف) | دائم |
| `ticket_tags` | `organization_id`, `name`, `color` | `unique(organization_id, name)` | `(organization_id)` | CASCADE للروابط | دائم |
| `ticket_tag_links` ✚ | `organization_id`, `ticket_id`, `tag_id` | `unique(ticket_id, tag_id)` | `(tag_id)` | CASCADE من التذكرة والوسم | دائم |

**ملاحظات تصميم التذاكر:**

- `ticket_number` نص للعرض (`ACME-1042`)، والتسلسل بيتولد داخل Transaction بقفل على صف عدّاد الشركة، مش بـ`MAX()+1` (اللي بيكسر مع التزامن).
- `version` للـOptimistic Locking: تعديلين متزامنين على نفس التذكرة، التاني يترفض بـ409 بدل ما يكتب فوق الأول بصمت.
- `last_activity_at` عمود منفصل عن `updated_at` لأنه بيتحدث بالرسائل كمان، وهو اللي بيتقرا في القائمة والترتيب.
- `customer_last_read_at` (إضافة D-10): آخر مرة العميل فتح التذكرة من البوابة، وبها بتتحسب علامة "جديد" في قائمة تذاكر البوابة. فاضي = العميل مفتحهاش من ساعة الإنشاء، فالتذكرة بتتحسب جديدة أول ما يرد عليها الفريق.
- `is_internal` على الرسالة مش جدول منفصل: نفس البنية، والفلترة إجبارية في الـRepository لكل استعلام بيتعرض للعميل.

### 4.6 المحادثات (Communication) — ٥ جداول

| الجدول | الحقول الأساسية | المفاتيح والقيود | الفهارس | العلاقات وسياسة الحذف | الاحتفاظ |
|--------|------------------|-------------------|---------|------------------------|----------|
| `conversations` | `organization_id`, `subject`, `ticket_id`, `customer_id`, `status`, `channel`, `assigned_membership_id`, `last_message_at`, `created_by_membership_id`, `closed_at` | — | `(organization_id, status, last_message_at desc)`, `(customer_id)`, `(ticket_id)` | `ticket_id` SET NULL، `customer_id` RESTRICT. حذف: أرشفة | دائم |
| `conversation_participants` | `organization_id`, `conversation_id`, `participant_type`, `membership_id`, `customer_id`, `joined_at`, `left_at` | قيدان جزئيان: `unique(conversation_id, membership_id)` و`unique(conversation_id, customer_id)` | `(membership_id)`, `(customer_id)` | CASCADE من المحادثة | دائم |
| `conversation_messages` | `organization_id`, `conversation_id`, `sender_type`, `sender_membership_id`, `sender_customer_id`, `body`, `message_type`, `client_message_id`, `edited_at`, `deleted_at` | `unique(conversation_id, client_message_id)` ← منع التكرار | `(conversation_id, created_at)`, `(organization_id, created_at desc)` | CASCADE من المحادثة | دائم |
| `conversation_read_states` ✚ | `organization_id`, `conversation_id`, `user_id`, `last_read_message_id`, `unread_count`, `updated_at` | `unique(conversation_id, user_id)` | `(user_id, unread_count)` | CASCADE | دائم |
| `message_attachments` | `organization_id`, `conversation_message_id`, `file_id` | `unique(conversation_message_id, file_id)` | `(file_id)` | CASCADE من الرسالة، `file_id` RESTRICT | دائم |

### 4.7 SLA — ٣ جداول

| الجدول | الحقول الأساسية | المفاتيح والقيود | الفهارس | العلاقات وسياسة الحذف | الاحتفاظ |
|--------|------------------|-------------------|---------|------------------------|----------|
| `sla_policies` | `organization_id`, `name`, `priority`, `first_response_minutes`, `resolution_minutes`, `pause_on_pending`, `is_active`, `is_default` | `unique(organization_id, priority)` | `(organization_id, is_active)` | RESTRICT من التذاكر (تُعطّل بدل الحذف) | دائم |
| `sla_tracking` | `organization_id`, `ticket_id`, `sla_policy_id`, `first_response_due_at`, `resolution_due_at`, `first_response_at`, `resolved_at`, `paused_at`, `total_paused_seconds`, `state`, `next_check_at`, `updated_at` | `unique(ticket_id)` | `(organization_id, state, next_check_at)`, `(organization_id, resolution_due_at)` | CASCADE من التذكرة، RESTRICT من السياسة | دائم |
| `sla_breaches` | `organization_id`, `ticket_id`, `sla_tracking_id`, `breach_type`, `due_at`, `breached_at`, `minutes_over`, `detected_by` | `unique(ticket_id, breach_type)` | `(organization_id, breached_at desc)` | CASCADE من التذكرة | دائم |

**السياسة الافتراضية بتتولد مع المؤسسة.** كل مؤسسة جديدة بتاخد سياسة `Default` على أولوية `normal` (أول رد ٢٤٠ دقيقة = ٤ ساعات عمل، حل ١٤٤٠ دقيقة = ٢٤ ساعة عمل، `pause_on_pending=true`) داخل نفس الترانزاكشن اللي بتتعمل فيه المؤسسة في `POST /auth/register`، فمفيش مؤسسة بدون سياسة أصلًا. المؤسسات القديمة اتغطت بترحيل `20261211020000_default_sla_policy_backfill` اللي بيدخل سياسة لأي مؤسسة ملهاش سياسة على `normal`، والترحيل idempotent (إعادة تشغيله بتدخل صفر صفوف).

**ليه `sla_tracking` جدول منفصل؟** لأن حساب الوقت المتبقي بيتقرا في كل قائمة تذاكر وفي كل تقرير. لو حسبناه لحظيًا من السياسة والتقويم، كل صف في القائمة يحتاج حسابه وتقويمه. الأعمدة المحسوبة تُخزن وتتحدث عند تغيّر الحالة أو الأولوية، والـWorker بيحدثها دوريًا.

### 4.8 قاعدة المعرفة (Knowledge) — ٦ جداول

> **منفذ** في migration `20261211010000_knowledge_base`: الست جداول موجودة، وكلها عليها RLS (`organization_id = current_setting('app.organization_id')`) ومسجّلة في `tenant-models.ts`. `article_translations.search_vector` عمود مولّد بـ`to_tsvector('simple', …)` وعليه فهرس GIN، وفريد الـslug على المقالات جزئي (`where deleted_at is null`) عشان الـslug يتحرر بعد الحذف الناعم. وبما إن فريد الـslug في `article_translations` مش ممكن يكون جزئي (بيخص صف في جدول تاني)، الحذف الناعم بيعيد تسمية slug المقال وslug كل لغة لـ`<slug>-deleted-<8 حروف من المعرّف>`، فالاسم الأصلي بيتحرر والصفوف التاريخية تفضل موجودة.

| الجدول | الحقول الأساسية | المفاتيح والقيود | الفهارس | العلاقات وسياسة الحذف | الاحتفاظ |
|--------|------------------|-------------------|---------|------------------------|----------|
| `knowledge_categories` | `organization_id`, `parent_id`, `name`, `slug`, `description`, `sort_order`, `is_active` | `unique(organization_id, slug)` | `(organization_id, parent_id)` | `parent_id` SET NULL (منع الدوران بفحص في الـService) | دائم |
| `knowledge_articles` | `organization_id`, `category_id`, `author_membership_id`, `slug`, `cover_file_id`, `status`, `default_locale`, `published_at`, `view_count`, `deleted_at` | `unique(organization_id, slug) where deleted_at is null` | `(organization_id, status, published_at desc)`, `(category_id)` | `category_id` SET NULL، `cover_file_id` SET NULL | دائم |
| `article_translations` | `organization_id`, `article_id`, `locale`, `title`, `slug`, `summary`, `content`, `status`, `published_at`, `seo_title`, `seo_description`, `search_vector tsvector` | `unique(article_id, locale)`, `unique(organization_id, locale, slug)` | GIN على `search_vector` | CASCADE من المقال | دائم |
| `article_feedback` | `organization_id`, `article_id`, `translation_id`, `user_id`, `is_helpful`, `comment` | — | `(article_id, created_at desc)` | CASCADE من المقال، `user_id` SET NULL | سنتان |
| `knowledge_tags` ✚ | `organization_id`, `name` | `unique(organization_id, name)` | — | CASCADE للروابط | دائم |
| `knowledge_article_tags` ✚ | `organization_id`, `article_id`, `tag_id` | `unique(article_id, tag_id)` | `(tag_id)` | CASCADE | دائم |

**الحالة لكل لغة:** `article_translations.status` هو المصدر الحقيقي للنشر. `knowledge_articles.status` هو حالة عامة (أرشيف كامل). النص بيقول صريح إن النسخة العربية والنسخة الإنجليزية لكل واحدة حالة مستقلة، والتصميم ده بيحققها بدون جدولين.

### 4.9 الإشعارات والتحليلات والتدقيق والملفات — ٨ جداول

| الجدول | الحقول الأساسية | المفاتيح والقيود | الفهارس | العلاقات وسياسة الحذف | الاحتفاظ |
|--------|------------------|-------------------|---------|------------------------|----------|
| `notifications` | `organization_id`, `recipient_user_id`, `type`, `title_key`, `body_params jsonb`, `entity_type`, `entity_id`, `read_at`, `expires_at` | — | `(recipient_user_id, read_at, created_at desc)`, `(organization_id, created_at desc)` | CASCADE من المستخدم | ٩٠ يومًا |
| `notification_preferences` | `user_id`, `organization_id`, `event_type`, `in_app`, `email` | `unique(user_id, organization_id, event_type)` | `(organization_id)` | CASCADE | دائم |
| `notification_deliveries` ✚ | `notification_id`, `channel`, `status`, `attempts`, `last_error`, `sent_at`, `job_id` | `unique(notification_id, channel)` | `(status, attempts)` | CASCADE من الإشعار | ٣٠ يومًا |
| `customer_satisfaction` ✚ | `organization_id`, `ticket_id`, `customer_id`, `rating smallint`, `comment`, `submitted_at`, `request_token_hash`, `request_sent_at`, `request_expires_at`, `hidden_at`, `hidden_by_user_id` | `unique(ticket_id)`، `unique(request_token_hash)`، `CHECK (rating IS NULL OR rating between 1 and 5)` — الصف بيتعمل وقت `resolved` والتقييم بيتكتب بعدين، فالـ`NULL` معناها "لسه ما قيّمش" | `(organization_id, submitted_at desc)` | CASCADE من التذكرة | دائم |
| `report_exports` | `organization_id`, `requested_by`, `report_type`, `format`, `filters jsonb`, `status`, `file_id`, `row_count`, `error`, `expires_at` | — | `(organization_id, created_at desc)`, `(status)` | `file_id` SET NULL | ٣٠ يومًا (الملف نفسه) |
| `audit_logs` | `organization_id`, `actor_user_id`, `actor_type`, `action`, `entity_type`, `entity_id`, `before jsonb`, `after jsonb`, `ip`, `user_agent`, `request_id` | — | `(organization_id, created_at desc)`, `(entity_type, entity_id)`, `(actor_user_id, created_at desc)` | `actor_user_id` SET NULL (السجل يبقى). ممنوع UPDATE/DELETE من التطبيق | ٢ سنة (أو حسب سياسة الشركة) |
| `platform_audit_logs` | `actor_user_id`, `action`, `entity_type`, `entity_id`, `before jsonb`, `after jsonb`, `ip`, `request_id`, `created_at` | — (مش جدول شركة) | `(created_at desc)`, `(entity_type, entity_id)`, `(actor_user_id, created_at desc)` | `actor_user_id` SET NULL. ممنوع UPDATE/DELETE من التطبيق | ٢ سنة |
| `stored_files` | `organization_id`, `owner_user_id`, `storage_driver`, `storage_key`, `original_name`, `mime_type`, `size_bytes`, `checksum_sha256`, `visibility`, `scan_status`, `status`, `entity_type`, `entity_id`, `deleted_at` | `unique(storage_key)` | `(organization_id, created_at desc)`, `(entity_type, entity_id)`, `(status)` | `owner_user_id` SET NULL. حذف: ناعم ثم حذف فعلي للبايتات بعد ٣٠ يومًا | دائم للبيانات الوصفية |
| `file_scan_results` ✚ | `file_id`, `provider`, `status`, `threat_name`, `scanned_at`, `raw jsonb` | `unique(file_id, provider)` | `(status)` | CASCADE من الملف | سنة |

### 4.9.1 حالة التنفيذ

> **منفذ** في migration `20261211030000_billing`: الجداول السبعة موجودة (`subscription_plans`, `plan_features`, `subscriptions`, `subscription_events`, `invoices`, `invoice_line_items`, `payment_transactions`)، والخمسة اللي عليها `organization_id` عليهم RLS ومسجلين في `tenant-models.ts`. إضافة على المستند: `invoice_line_items` أخد `organization_id` كمان (زي `message_attachments`) عشان السياسة تبقى على العمود نفسه مش على استعلام فرعي على الفاتورة. أرقام الفواتير بتتولد من `invoice_number_seq` (migration `20261211040000_invoice_number_seq`) لأن العدّاد على عدد الصفوف كان بيعمل تصادم على `unique(number)` بين مؤسستين. الخطة الافتراضية بتتسجل في الـseed (٤ خطط: starter/growth/scale/enterprise) ودي صفوف منصة مش بيانات ديمو.

> **منفذ** في migration `20261211050000_usage_notices` (إضافية بالكامل، مفيش أي جدول قديم اتغيّر أو اتسمّى): `usage_notices` هو علم "اتبلّغ مرة" لكل حد ولكل مستوى ولكل بيريود، والـ`notifications` الموجودة هي اللي بتعرض الإشعار. `level` نص مش enum عن قصد: المستويات (`warning`/`critical`/`exceeded`) قريبة من `usage-state.ts` والـAPI هي اللي بتحددها، وإضافة مستوى رابع ما تحتاجش migration.

> **منفذ** في migration `20261211070000_audit_logs` (إضافية بالكامل): `audit_logs` موجود بنفس الأعمدة والفهارس، وعليه RLS زي باقي جداول الشركة، ومسجّل في `tenant-models.ts`. الفرق الوحيد عن التصميم إن `actor_type` نص بقيد `CHECK ('user','system')` مش enum، لأن القيمة بتتحط من الكود ومش محتاجة نوع في الداتابيز. الصلاحية على الجدول لـ`nexadesk_app` هي `SELECT, INSERT` بس — مفيش `UPDATE` ولا `DELETE`، فقاعدة T-20 محفوظة بgrant مش بانضباط كود.

### 4.10 جداول مساندة — ٣ جداول

| الجدول | الحقول الأساسية | المفاتيح والقيود | الفهارس | العلاقات وسياسة الحذف | الاحتفاظ |
|--------|------------------|-------------------|---------|------------------------|----------|
| `saved_filters` ✚ | `organization_id`, `user_id`, `name`, `resource`, `query jsonb`, `is_shared` | `unique(organization_id, user_id, name)` | `(organization_id, resource)` | CASCADE من المستخدم | دائم |
| `idempotency_keys` ✚ | `scope`, `key`, `organization_id`, `user_id`, `request_hash`, `response_status`, `response_body jsonb`, `expires_at` | `unique(scope, key)` | `(expires_at)` | لا علاقات (تنظيف دوري) | ٢٤ ساعة |
| `outbox_events` ✚ | `organization_id`, `event_type`, `aggregate_type`, `aggregate_id`, `payload jsonb`, `status`, `attempts`, `available_at`, `dispatched_at` | — | `(status, available_at)` | — | ٧ أيام بعد الإرسال |

---

## 5. سياسة الحذف لكل علاقة (Cascade Policy)

قاعدة عامة: **CASCADE للبيانات التابعة بلا قيمة مستقلة، RESTRICT لكل ما يمثل سجلًا أو تاريخًا، SET NULL للربط الاختياري.**

| العلاقة | السياسة | السبب |
|---------|---------|-------|
| `organizations → memberships` | CASCADE (نظريًا) / عمليًا ممنوع الحذف | الشركة تتأرشف مش تتحذف |
| `organizations → tickets` | RESTRICT | لا تُحذف تذاكر بحذف شركة |
| `users → memberships` | RESTRICT | المستخدم يُعطّل، ما يُحذفش |
| `roles → memberships` | RESTRICT | ممنوع حذف دور مستخدم |
| `roles → role_permissions` | CASCADE | الصلاحيات جزء من الدور |
| `tickets → ticket_messages` | CASCADE | الرسالة بلا معنى بدون تذكرة (والحذف النهائي للتذكرة إداري) |
| `tickets → ticket_activities` | CASCADE | نفس السبب |
| `tickets → ticket_attachments` | CASCADE | الربط فقط، والملف نفسه RESTRICT |
| `tickets → sla_tracking` | CASCADE | تتبع واحد لكل تذكرة |
| `tickets → customer_satisfaction` | CASCADE | التقييم تابع للتذكرة |
| `conversations → conversation_messages` | CASCADE | نفس منطق التذاكر |
| `stored_files` كمرجع من أي جدول | RESTRICT | ممنوع حذف ملف مستخدم في رسالة |
| `departments → tickets` | SET NULL | التذكرة تفضل موجودة لو القسم اتشال |
| `memberships → tickets.assigned` | SET NULL | تعيين يبقى فاضي مش يتحذف |
| `sla_policies → tickets` | RESTRICT | السياسة تُعطّل، ما تتحذفش |
| `subscription_plans → subscriptions` | RESTRICT | الخطة تُعطّل، ما تتحذفش |

> **الوضع الفعلي لـ`platform_settings` (١١ ديسمبر ٢٠٢٦):** الجدول كان من الـinit migration، والـmigration
> `20261211140000_platform_settings_fields` ضاف الحقول الناقصة من التصميم: `security_policy jsonb`
> (الحد الأدنى للأمان: طول كلمة المرور، عدد المحاولات، مدة القفل، مدة الخمول)، `mail_settings jsonb`
> (اسم المُرسل وبريده والـreply-to)، و`updated_by` بمفتاح أجنبي لـ`users` بـ`SET NULL`. العمود اسمه
> `maintenance_note` مش `maintenance_message` زي التصميم — الاسم اتساب زي ما هو لأن تغييره كسر
> migration قديم.

> **منفذ** في migration `20261211080000_platform_audit_logs` (إضافية بالكامل): `platform_audit_logs`
> بيسجل اللي إدارة المنصة عملته عبر المؤسسات (`organization.suspended`, `organization.reactivated`,
> `plan.created`, `plan.updated`). مفيش `organization_id` لأنه بيغطي تغييرات مش تابعة لشركة واحدة زي
> حدود الخطة. السياسة عليه `app.platform_admin = 'on'` بس، والـGUC ده مبيتظبطش غير في
> `PlatformPrismaService.withPlatform`، والصلاحية `SELECT, INSERT` فقط — append-only زي سجل الشركة.

**`organizations.is_test` (١١ ديسمبر ٢٠٢٦):** عمود `boolean not null default false` + فهرس
`(is_test)`. الشركات اللي اتولدت من الاختبارات الآلية أو من بذور الـe2e بتتعلّم `true`، والشاشات
والمؤشرات بتستبعدها افتراضيًا. الـbackfill في الmigration علّم الشركات اللي بريد مالكها على
`@example.test` أو `@example.com` بس؛ أي شركة حقيقية تفضل `false`. العمود مش بيأثر على RLS ولا
على حدود الباقات — بيأثر على العرض والتقارير بس.

**قاعدة الحذف النهائي:** مفيش أي مسار في التطبيق بيعمل `DELETE` على `organizations` أو `users` أو `tickets`. الحذف الفعلي بيتم بأمر إداري موثق (script) بعد تصدير البيانات، وبيسجل في `audit_logs` بنوع `admin_purge`.
**ومن ١١ ديسمبر ٢٠٢٦ القاعدة دي محفوظة بالـgrant مش بالكود بس:** migration `20261211101000_no_hard_delete`
بيسحب `DELETE` على الجداول التلاتة من `nexadesk_app`، فلو حد كتب `delete` في الكود بعد كده الداتابيز هترفض،
والاختبار `test/append-only.e2e-spec.ts` بيتأكد من الصلاحيات.

---

## 6. سياسة الاحتفاظ بالبيانات (Retention)

| البيانات | المدة | بعد المدة |
|----------|------|-----------|
| التذاكر ورسائلها ونشاطها | دائم | أرشفة فقط، لا حذف |
| العملاء وملاحظاتهم | دائم | حذف ناعم عند الطلب |
| المحادثات ورسائلها | ٢ سنة من آخر رسالة | أرشفة |
| سجلات التدقيق | ٢ سنة (افتراضي، قابل للضبط لكل شركة) | تصدير ثم حذف |
| الجلسات (المستخدمة) | ٣٠ يومًا بعد الانتهاء | حذف |
| توكنات الاستعادة والتحقق | ٧ أيام | حذف |
| الإشعارات | ٩٠ يومًا | حذف |
| `notification_deliveries` | ٣٠ يومًا | حذف |
| ملفات التقارير المصدّرة | ٣٠ يومًا | حذف الملف + البايتات |
| بايتات الملفات المحذوفة ناعمًا | ٣٠ يومًا | حذف فعلي من التخزين |
| `idempotency_keys` | ٢٤ ساعة | حذف |
| `outbox_events` | ٧ أيام | حذف |
| الفواتير والمدفوعات | ٧ سنوات | لا حذف |
| بيانات الاعتماد الأمنية (محاولات الدخول) | سنة | تجميع |

كل مدة من دول ليها Job تنظيف في `jobs`، وممنوع تعتمد على تشغيل يدوي.

---

## 7. الفهارس والاستعلامات الحارة

الفهارس مش "نضيفها كلها"، دي الفهارس اللي بتحل استعلامات موجودة فعلًا في المواصفات:

| الشاشة / الاستعلام | الاستعلام | الفهرس اللي بيخدمه |
|--------------------|-----------|---------------------|
| قائمة التذاكر (الافتراضية) | `where organization_id=? and status in (...) order by last_activity_at desc` | `(organization_id, status, last_activity_at desc)` |
| تذاكري (الوكيل) | `where organization_id=? and assigned_membership_id=? and status=?` | `(organization_id, assigned_membership_id, status)` |
| المتأخرة SLA | `where organization_id=? and resolution_due_at < now()` | `(organization_id, resolution_due_at)` |
| فحص الـWorker | `where organization_id=? and state=? and next_check_at<=now()` | `(organization_id, state, next_check_at)` |
| صفحة التذكرة | `where ticket_id=? order by created_at` | `(ticket_id, created_at)` |
| بحث العميل بالاسم | `full_name ILIKE '%...%'` | GIN trigram على `full_name` |
| بحث التذاكر بالنص | `search_vector @@ query` | GIN على `tsvector` |
| إشعارات المستخدم | `where recipient_user_id=? order by created_at desc` | `(recipient_user_id, read_at, created_at desc)` |
| تدقيق كيان | `where entity_type=? and entity_id=?` | `(entity_type, entity_id)` |
| حدود الخطة | `count(*) from tickets where organization_id=? and created_at >= ?` | `(organization_id, created_at)` |

**قاعدة:** كل استعلام جديد في أي مرحلة لازم يمر على `EXPLAIN ANALYZE` ببيانات تجريبية واقعية (١٠٠ ألف تذكرة) قبل ما يتقبل. الفهرس اللي مش بيخدم استعلام بيتشال.

---

## 8. تطبيق العزل داخل قاعدة البيانات (RLS)

```sql
-- مثال على tickets، ويتكرر على الجداول الحساسة
ALTER TABLE tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE tickets FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON tickets
  USING (organization_id = current_setting('app.organization_id', true)::uuid)
  WITH CHECK (organization_id = current_setting('app.organization_id', true)::uuid);
```

**طريقة الاستخدام مع Prisma:** كل Transaction بتفتح بـ`SET LOCAL app.organization_id = '<uuid>'` قبل أي استعلام. السبب `SET LOCAL` مش `SET`: القيمة بتموت مع نهاية الـTransaction، فمفيش شركة "عالقة" على اتصال في الـPool.

**الحساب اللي التطبيق بيستخدمه** مش مالك الجدول، ولا يملك `BYPASSRLS`. حساب الميجريشن فقط هو اللي يملك الصلاحيات الكاملة.

**متى تتعطل السياسة:** عمليات المنصة (Super Admin) والـJobs اللي بتلف على كل الشركات بتستخدم اتصالًا منفصلًا بدور أعلى بصلاحيات محددة ومسجلة، مش تعطيل السياسة على الاتصال العام.

**الثمن:** كل Transaction بتاخد جملة إضافية، وأي استعلام خارج Transaction بيشوف صفر صفوف. ده مقصود: يخلي الخطأ ظاهر فورًا.

التفصيل الأمني والاختبارات في `04-security.md`.

---

## 9. الميجريشن والبيانات التجريبية

| البند | القرار |
|-------|--------|
| أداة الميجريشن | `prisma migrate` بملفات SQL مراجعة يدويًا قبل التطبيق |
| ترتيب الميجريشن | سلسلة واحدة (`migrate deploy`) — ممنوع `db push` في أي بيئة غير محلية |
| وقت التطبيق | خدمة `migrate` مرة واحدة في Compose، وخطوة CI في الإنتاج — ممنوع عند بدء كل نسخة (OPS-10) |
| الميجريشن الكاسر | ثلاثة خطوات: إضافة عمود جديد → تعبئة → إزالة القديم في ميجريشن تالية |
| البيانات التجريبية | `prisma/seed.ts` مع `SEED_MODE=demo`، بيانات عربية وإنجليزية، بدون أي بيانات شخص حقيقي |
| كلمات مرور الديمو | من متغير بيئة، وممنوع تشغيل السيد في الإنتاج (`NODE_ENV=production` يرفض) |
| التراجع | ميجريشن لكل تغيير مع خطة تراجع مكتوبة لو البيانات اتحركت |

---

## 10. نقاط مفتوحة في تصميم البيانات

| # | النقطة | القرار المقترح | تحتاج موافقة؟ |
|---|--------|----------------|----------------|
| DBQ-01 | RLS على الجداول الحساسة ولا تطبيق فقط؟ | تنفيذ RLS (قرار D-03) | ✅ |
| DBQ-02 | UUIDv7 ولا تسلسل مع UUID | UUIDv7، والرقم البشري للتذاكر فقط | ❌ |
| DBQ-03 | مستخدم بأكثر من دور في نفس الشركة؟ | دور واحد لكل عضوية الآن (زي المواصفات)، والتعدد لاحقًا بجدول `membership_roles` | ✅ |
| DBQ-04 | الفلوس `numeric` ولا `bigint` بالقرش | `numeric(12,2)` — أوضح للمحاسبة والتقارير | ❌ |
| DBQ-05 | تقسيم `audit_logs` بالشهر | نعم لو تخطى ٥ ملايين صف | ❌ |
| DBQ-06 | تخزين محتوى المقال كـHTML ولا Markdown | HTML من محرر غني + تعقيم على الـBackend | ✅ |
| DBQ-07 | أرشفة المحادثات بعد سنتين | نعم، أرشفة مش حذف | ❌ |
