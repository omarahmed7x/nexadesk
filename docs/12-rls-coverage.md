# تغطية RLS — الجداول وسياساتها واختباراتها

**الغرض:** أي جدول فيه بيانات شركة لازم يبقى محمي على مستوى قاعدة البيانات، ومربوط بسياسة واختبار. المستند ده هو المرجع الوحيد: لو جدول مش موجود هنا، يبقى محميته ناقصة.

**القرار المعتمد (D-03):** RLS على سبعة جداول بالظبط: `tickets`, `ticket_messages`, `customers`, `conversations`, `conversation_messages`, `stored_files`, `audit_logs`.

**قرار أومر (٩ ديسمبر ٢٠٢٦):** الميكانيزم يتنفذ الآن على الجداول الموجودة، والجداول السبعة كل واحد ياخد سياسته **في نفس الـmigration اللي بينشئه**، مش تذكرة لاحقة. المستند ده بيثبت الاتنين.

---

## ١. إعدادات أساسية

| البند | القيمة | ليه |
|-------|--------|-----|
| دور التطبيق | `nexadesk_app` (LOGIN، مش superuser، من غير `BYPASSRLS`) | مالك قاعدة البيانات بيتخطى RLS، فالتطبيق لازم يتصل بدور عادي وإلا كل اختبارات العزل بتبقى كذبة |
| تفعيل السياسة | `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` | `FORCE` بيمنع المالك نفسه من تخطيها |
| سياق الشركة | `set_config('app.organization_id', $1, true)` و `set_config('app.user_id', $1, true)` | المعامل الثالث `true` = `SET LOCAL`، أي داخل الـtransaction وبس، فمستحيل يتسرب على اتصال تاني في الـpool |
| شكل القراءة | `nullif(current_setting('app.organization_id', true), '')::uuid` | من غير سياق بيرجع `NULL`، والمقارنة بـ`NULL` معناها صفر صفوف |
| الوصول للـpool | كل استعلام tenant بيتنفذ في `$transaction` خاص بيه فيه الـ`set_config` | ده اللي بيمنع تسريب السياق (ISO-24) |

---

## ٢. الجداول المطبّق عليها RLS دلوقتي (المراحل ٢ و٣)

| الجدول | السياسة | القاعدة | الاختبارات اللي بتغطيها |
|--------|---------|---------|--------------------------|
| `memberships` | `memberships_tenant_isolation` (ALL) | القراءة: صفوف الشركة الحالية، **أو** صفوف المستخدم نفسه (عشان مبدّل الشركات). الكتابة: صفوف الشركة الحالية بس | `security.e2e-spec.ts` → «a tenant table queried with no context returns no rows»، «the same table returns rows inside a tenant transaction»، «context does not bleed across pooled connections»، «tampering with a membership id from another organization returns 404»، «an organization cannot assign a role that belongs to another organization» |
| `roles` | `roles_tenant_isolation` (ALL) | أدوار الشركة الحالية + قوالب النظام (`organization_id IS NULL`) للقراءة بس، والكتابة في القوالب مسموحة من غير سياق شركة (الـseed) | «PERM-05: a system role template cannot be edited»، «an organization cannot assign a role that belongs to another organization» |
| `user_sessions` | `user_sessions_tenant_isolation` (ALL) | صفوف الشركة، أو صفوف المستخدم صاحب الجلسة (التدوير والإبطال بيحصلوا قبل ما يكون فيه سياق شركة) | «PERM-06: the last owner cannot demote themselves» (بيعتمد على إبطال الجلسات)، «ISO-14: a suspended member loses access immediately»، «refresh reuse revokes the family» (في `auth` e2e) |
| `invitations` | `invitations_tenant_isolation` (ALL) | بيانات شركة بشكل صريح: مفيش استثناء للمستخدم | «invites a new member and lets them accept»، «ISO-23: an invitation to a second organization does not move an existing account» |
| `departments` | `departments_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | `tenant-tables.e2e-spec.ts` |
| `customers` | `customers_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | `tenant-tables.e2e-spec.ts` → «a customer written by one organization is invisible to the other» |
| `customer_notes` | `customer_notes_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | `tenant-tables.e2e-spec.ts` → «a customer note cannot be read from another organization» |
| `stored_files` | `stored_files_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | `tenant-tables.e2e-spec.ts` → «a stored file row is tenant isolated too» |
| `tickets` | `tickets_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | `tenant-tables.e2e-spec.ts`، و`tickets.e2e-spec.ts` → «never shows another organization’s ticket» |
| `ticket_messages` | `ticket_messages_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | `tickets.e2e-spec.ts` → «keeps an internal note out of a list that asks for public messages only» + اختبار العزل |
| `ticket_activities` | `ticket_activities_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | `tickets.e2e-spec.ts` → «stores an attachment, returns the same bytes, and keeps the activity trail» |
| `ticket_categories` | `ticket_categories_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | `tenant-tables.e2e-spec.ts` |
| `ticket_counters` | `ticket_counters_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | `tickets.e2e-spec.ts` → «gives two tickets opened one after the other consecutive numbers» |
| `ticket_attachments` | `ticket_attachments_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | `tickets.e2e-spec.ts` → تحميل مرفق من مؤسسة أخرى يرجّع 404 |
| `ticket_tags` | `ticket_tags_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | `tickets.e2e-spec.ts` → «creates a tag once…»، و«never lets one organization tag a ticket with another organization’s tag» |
| `ticket_tag_links` | `ticket_tag_links_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | `tickets.e2e-spec.ts` → «assigns tags to a ticket, records the change, and filters the list by tag» + اختبار الوسم من مؤسسة تانية (404 `TAG_NOT_FOUND`) |
| `conversations` | `conversations_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | `conversations.e2e-spec.ts` → «never shows another organization’s conversation or lets it be written to» |
| `conversation_participants` | `conversation_participants_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | نفس الاختبار: إنشاء محادثة بمشاركين في شركة A لا يُقرأ من شركة B |
| `conversation_messages` | `conversation_messages_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | نفس الاختبار: محاولة كتابة رسالة في محادثة شركة A من شركة B ترجع 404 |
| `conversation_read_states` | `conversation_read_states_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | نفس الاختبار: تعليم كمقروء من شركة B على محادثة شركة A يرجع 404 |
| `message_attachments` | `message_attachments_tenant_isolation` (ALL) | صفوف الشركة الحالية بس | نفس اختبار المحادثات: ملف من محادثة تانية يترفض 404 عند الربط برسالة |
| `customer_satisfaction` | `customer_satisfaction_tenant_isolation` (ALL) | صفوف الشركة الحالية بس، والبوابة بتفلتر كمان على العميل | `csat.e2e-spec.ts` → «never lets a customer rate a ticket that is not theirs»: عميل تاني على نفس المؤسسة بياخد 404 على التقييم |
| `audit_logs` | `audit_logs_tenant_isolation` (ALL) | صفوف الشركة الحالية بس، والصلاحية على الجدول `SELECT, INSERT` فقط (append-only) | `audit-log.e2e-spec.ts` → «never shows one organization the other organization trail» |
| `usage_notices` | `usage_notices_tenant_isolation` (ALL) | صفوف الشركة الحالية بس، والـpass بيدخل بسياق كل شركة لوحده | `usage-notices.e2e-spec.ts` → «keeps one organization’s notices away from another»: إشعارات شركة مش ظاهرة في جرس شركة تانية، والقراءة بره سياق الشركة بترجع صفر |
| `notifications` | `notifications_tenant_isolation` (ALL) | صفوف الشركة الحالية بس، والخدمة بتفلتر كمان على المستلم | `conversations.e2e-spec.ts` → «tells the other members about a new message, and lets them clear it»: مؤسسة تانية بتحاول تقرأ أو تمسح إشعار غيرها فبترجع 404 |

### دوال `SECURITY DEFINER` (بابين ضيقين، وكل واحد له سبب مكتوب)

| الدالة | بتقرا إيه | ليه محتاجة تتخطى RLS | الاختبار |
|--------|-----------|----------------------|----------|
| `auth_session_by_hash(text)` | صف جلسة واحد بالـhash بتاع refresh token | التجديد بيحصل ومعاه التوكن بس، مفيش سياق شركة ولا مستخدم | «refresh rotates the token pair»، «reuse of a rotated refresh token revokes the family» |
| `auth_invitation_by_hash(text)` | صف دعوة واحد بالـhash بتاع التوكن | قبول الدعوة بيحصل قبل ما يكون فيه أي حساب أو جلسة | «invites a new member and lets them accept»، «ISO-23» |

الاتنين `REVOKE ALL ... FROM PUBLIC` و`GRANT EXECUTE` لـ`nexadesk_app` بس، وبيرجعوا صف واحد بالكتير.

---

## ٣. الجداول السبعة المعتمدة (D-03) — كل واحد وسياسة في نفس الـmigration

| الجدول | المرحلة | الـmigration اللي هتنشئه ومعاها السياسة | سياسة القراءة المخططة | الاختبار المطلوب قبل قفل المرحلة |
|--------|---------|------------------------------------------|------------------------|-----------------------------------|
| `customers` | Phase 3 — ✅ منفذ في `20261209150000_support_foundation` | نفس migration إنشاء جدول العملاء | صفوف الشركة الحالية بس؛ الحذف الناعم ما يظهرش | عميل شركة A ما يظهرش في قائمة شركة B، وطلب `GET /customers/:id` بمعرّف من شركة B بيرجع 404 |
| `tickets` | Phase 3 | نفس migration إنشاء جدول التذاكر | صفوف الشركة الحالية بس | تذكرة شركة B مش بتتقرا ولا بتتعدل من جلسة شركة A، حتى بعد تغيير الـid في الطلب |
| `ticket_messages` | Phase 3 | نفس migration إنشاء جدول رسائل التذاكر | صفوف الشركة + منع قراءة `is_internal` للعميل (سياسة تانية على نفس الجدول) | الملاحظة الداخلية مستحيلة تظهر في أي استجابة للعميل (معيار خروج Phase 3) |
| `conversations` | Phase 4 | نفس migration إنشاء جدول المحادثات | صفوف الشركة الحالية بس | محادثة شركة B مش بتتقرا من شركة A |
| `conversation_messages` | Phase 4 | نفس migration إنشاء جدول رسائل المحادثات | صفوف الشركة الحالية بس | رسالة من محادثة شركة B مش بتظهر، وإعادة الإرسال بنفس `client_message_id` ما بتكررش |
| `stored_files` | Phase 3 — ✅ منفذ في `20261209150000_support_foundation` | نفس migration إنشاء جدول الملفات | صفوف الشركة + `visibility` بتمنع الوصول العام | تنزيل ملف بمعرّف شركة B بيرجع 404، والملف المحذوف ناعم ما بيترجعش |
| `audit_logs` | Phase 7 | نفس migration إنشاء جدول سجل التدقيق | قراءة بصلاحية منفصلة، وممنوع `UPDATE`/`DELETE` من التطبيق (سياسة append-only) | ISO-11: `GET /audit-logs` بفلتر شركة B بيرجع 403/404، ومحاولة تعديل سجل مرفوضة على مستوى القاعدة |
| `platform_audit_logs` | Phase 7 | migration `20261211080000_platform_audit_logs` | السياسة `app.platform_admin = 'on'` بس، والـGUC بيتظبط في `PlatformPrismaService` وحده؛ `SELECT, INSERT` فقط | T-21: `GET /platform/audit-logs` بتوكن شركة بيرجع 403 (`platform-admin.e2e-spec.ts`) |

> ملاحظة: `departments`, `categories`, `sla_policies`, `knowledge_base_articles`, `notifications` وغيرها من جداول الشركة مش من السبعة المعتمدة، لكنها هتاخد نفس المعاملة وقت إنشائها. السبعة هي الحد الأدنى المتعاقد عليه، مش الحد الأقصى.

---

## ٤. إزاي تتأكد بنفسك

```bash
# ١) قائمة السياسات الفعلية على قاعدة البيانات
psql "$DATABASE_URL" -c "SELECT tablename, policyname, cmd FROM pg_policies WHERE schemaname='public' ORDER BY tablename"

# ٢) قراءة بدون سياق شركة (المفروض صفر صفوف)
psql "$APP_DATABASE_URL" -c "SELECT count(*) FROM memberships"

# ٣) قراءة داخل transaction بسياق شركة
psql "$APP_DATABASE_URL" -c "BEGIN; SELECT set_config('app.organization_id','<uuid>',true); SELECT count(*) FROM memberships; COMMIT;"

# ٤) الاختبارات
pnpm --filter @nexadesk/api test        # وحدة
pnpm --filter @nexadesk/api test:e2e    # عزل وصلاحيات وRLS
```

## ٥. سجل التغييرات

| التاريخ | التغيير | السبب |
|---------|---------|-------|
| ٩ ديسمبر ٢٠٢٦ | `20261209131000_row_level_security` | أول تطبيق: أربع جداول موجودة |
| ٩ ديسمبر ٢٠٢٦ | `20261209132000_rls_auth_paths` | تسجيل الدخول بيقرا الدور قبل وجود سياق شركة، والتجديد بيقرا الجلسة بالتوكن |
| ٩ ديسمبر ٢٠٢٦ | `20261209132500_rls_session_own_rows` | تدوير وإبطال الجلسة بيحصلوا قبل وجود سياق شركة |
| ٩ ديسمبر ٢٠٢٦ | `20261209133000_rls_invitation_lookup` | قبول الدعوة بيحصل قبل وجود حساب أو جلسة |
| ٩ ديسمبر ٢٠٢٦ | `20261209142000_require_email_verification` | تأكيد البريد إجباري قبل الدخول، والحسابات القديمة اتعوّضت كأنها مؤكدة |
| ٩ ديسمبر ٢٠٢٦ | `20261209150000_support_foundation` | `departments`, `customers`, `customer_notes`, `stored_files` اتعملوا ومعاهم سياساتهم في نفس الـmigration |
| ٩ ديسمبر ٢٠٢٦ | `20261209172030_tickets_support` | `tickets`, `ticket_messages`, `ticket_activities`, `ticket_categories`, `ticket_counters` بنفس القاعدة |
| ٩ ديسمبر ٢٠٢٦ | `20261209193656_ticket_attachments` | `ticket_attachments` بنفس القاعدة |
| ٩ ديسمبر ٢٠٢٦ | `20261209195230_ticket_tags` | `ticket_tags` و`ticket_tag_links` بنفس القاعدة: الوسم مشترك داخل المؤسسة، ورابط الوسم بيتقرا ويكتب في نطاق شركته بس |
| ٩ ديسمبر ٢٠٢٦ | `20261209200050_conversations` | `conversations`, `conversation_participants`, `conversation_messages`, `conversation_read_states` بنفس القاعدة، ومعاهم فهرسين فريدين جزئيين للمشاركين (عضو واحد لكل محادثة، وعميل واحد) |
| ١٠ ديسمبر ٢٠٢٦ | `20261210071518_notifications` | `notifications` بنفس القاعدة، وعمولة الاحتفاظ ٩٠ يومًا في عمود `expires_at` |
| ١٠ ديسمبر ٢٠٢٦ | `20261210094500_message_attachments` | `message_attachments` (مرفقات رسائل المحادثة) بنفس سياسة المحادثات، والفهرس الفريد على (الرسالة، الملف) |
| ١١ ديسمبر ٢٠٢٦ | `20261211060000_customer_satisfaction` | `customer_satisfaction` بنفس القاعدة، ومفتاح فريد على `ticket_id` هو اللي بينفّذ «تقييم واحد لكل تذكرة» وبيمنع طلب تاني بعد إعادة الفتح |
| ١١ ديسمبر ٢٠٢٦ | `20261211070000_audit_logs` | `audit_logs` بسياسته، والـgrant `SELECT, INSERT` بس عشان السجل ما يتعدلش ولا يتمسح من التطبيق |
| ١١ ديسمبر ٢٠٢٦ | `20261211080000_platform_audit_logs` | `platform_audit_logs` بسياسته `app.platform_admin`، والـgrant `SELECT, INSERT` بس |
| ١١ ديسمبر ٢٠٢٦ | `20261211101000_no_hard_delete` | سحب `DELETE` على `organizations` و`users` و`tickets` من دور التطبيق: قاعدة «مفيش حذف نهائي من التطبيق» في docs/03 بقت محفوظة بالـgrant. والاختبار الجديد `test/tenant-rls-coverage.e2e-spec.ts` بيتأكد من الداتابيز إن كل جدول فيه `organization_id` عنده RLS مفعّل ومفروض وعليه سياسة واحدة على الأقل |
| ١١ ديسمبر ٢٠٢٦ | `20261211095000_append_only_grants` | **إصلاح ثغرة**: صلاحيات الداتابيز الافتراضية كانت بتدي `nexadesk_app` كل الحقوق (`INSERT, SELECT, UPDATE, DELETE`) على كل جدول جديد، فالـ`GRANT SELECT, INSERT` في migration السجل مكانش بيشيل حاجة — يعني السجل كان **قابل للتعديل والحذف** من التطبيق رغم إن التوثيق بيقول العكس. الـmigration ده بيسحب `UPDATE, DELETE` من `audit_logs` و`platform_audit_logs`، و`DELETE` من `platform_settings`. الاختبار `test/append-only.e2e-spec.ts` بيسأل الداتابيز نفسها كدور التطبيق وبيمنع رجوع الثغرة |
| ١١ ديسمبر ٢٠٢٦ | `20261211050000_usage_notices` | `usage_notices` بنفس القاعدة، وسياسة الشركة في نفس الـmigration. الجدول إضافي: مفيش جدول قديم اتغيّر، والإشعارات نفسها في `notifications` الموجودة |
| ١١ ديسمبر ٢٠٢٦ | `20261211030000_billing` | `subscriptions`, `subscription_events`, `invoices`, `invoice_line_items`, `payment_transactions` بنفس القاعدة. `subscription_plans` و`plan_features` جداول منصة (بدون `organization_id`) فمالهاش RLS، والصلاحية عليها `SELECT` للـapp role بس |
