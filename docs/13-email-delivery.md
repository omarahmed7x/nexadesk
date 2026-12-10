# 13 — تسليم البريد (Resend)

**القرار:** عمر اختار Resend للبريد الحقيقي في ١٠ ديسمبر ٢٠٢٦، ٣:٣١ م (عبر main). ده بيقفل D-08.

المستند ده بيوصف الشكل اللي البريد بيمشي بيه في NexaDesk، واللي لازم يتحقق قبل ما أي رسالة تخرج
لعميل حقيقي. مفيش تصميم UI اتغير ومفيش منطق اتغير بره مسار البريد نفسه.

## 1. المزوّد ورا واجهة

```
MailProvider (interface)
├── LogProvider      // التطوير: بيكتب نص الرسالة في اللوج، ومقفول في الإنتاج بقفلين
└── ResendProvider   // الإنتاج: POST https://api.resend.com/emails
```

الخدمة بتختار المزوّد من `MAIL_DRIVER` عند التشغيل، ومفيش أي كود تاني بيعرف مين المزوّد.
`MailProvider.send()` بترجع `providerMessageId` (أو null للـlog)، وأي فشل بيرمي `MailSendError`
فيه `retryable` و`status`. مزود تاني (Brevo، SES، SMTP، أو تنفيذ Laravel منفصل) معناه
implementation جديد للواجهة دي وخلاص — من غير أي تغيير في مسار الدعوات أو التحقق.

## 2. الطابور والمحاولات

- الطابور على Redis اللي الـAPI شغال عليه أصلًا (`REDIS_URL`)، من غير أي مكتبة إضافية:
  قائمة `mail:queue` بـ`LPUSH` من المنتج و`BRPOPLPUSH` للقائمة `mail:working` في العامل.
- العامل جوه الـAPI (`MailWorker`)، بيقوم مع `OnModuleInit` وبيقفل مع `OnModuleDestroy`.
- كل محاولة بتتسجل في الداتابيز قبل وبعد الإرسال. لو العملية وقعت في النص، رسالة في `mail:working`
  بترجع للطابور عند التشغيل (at-least-once)، والتسليم مكرر أهون من رسالة ضايعة.
- العامل بيشتغل من غير request، فبيحدد المؤسسة بنفسه من `organizationId` اللي في الرسالة وبيعمل
  كل قراءة وكتابة جوه `withTenantTransaction`: جدول التسليم تحت RLS زيه زي أي جدول تاني، والقراءة
  من غير سياق مؤسسة مش بترجع حاجة أصلًا.
- الرسالة بتتحط في الطابور جوه ترانزاكشن الطلب، فممكن العامل يوصلها قبل ما صف التسليم يتعمل commit.
  في الحالة دي بيرجّعها بتأخير ثانيتين (٥ محاولات) بدل ما يرميها، وبعد كده بس يعتبرها ضايعة.
- التباعد: ١ دقيقة، ٥ دقائق، ١٥ دقيقة، ساعة، ٦ ساعات — ٥ محاولات، بعدها الحالة `failed` نهائي
  وباين في الداتابيز. الأخطاء غير القابلة للإعادة (٤٠٠ من المزوّد، إيميل غير صالح) بتفشل من أول مرة.
- كل رسالة ليها `dedupe_key` (مثلاً `portal-invite:<tokenId>`)، فإعادة المحاولة أو إعادة التشغيل
  مش بتبعت نفس الرسالة مرتين.

## 3. الحالة في الداتابيز

جدول `email_deliveries` (منظم، ومسجل في `tenant-models.ts` وليه سياسة RLS في نفس الميجريشن):

| العمود | المعنى |
|---|---|
| `status` | `queued` / `sending` / `sent` / `failed` / `abandoned` |
| `attempts` | عدد المحاولات اللي اتعملت |
| `next_attempt_at` | ميعاد المحاولة الجاية |
| `provider`, `provider_message_id` | مين بعت ومعرف الرسالة عنده |
| `last_error` | آخر خطأ **بعد التنقيح** (مفيش لينكات ولا مفاتيح) |
| `sent_at`, `failed_at` | التوقيتات |

**مهم:** الجدول مش بيخزن نص الرسالة ولا التوكن ولا الـAPI key. النص بيعيش في الطابور (Redis)
لحد ما يتبعت، وبعد كده بيتشال (`LREM`). التوكن نفسه في الداتابيز موجود كـhash بس، زي ما كان.

## 4. التوكنات والمفاتيح مش بتدخل اللوج

1. `LogProvider` لسه مقفول في الإنتاج بقفلين زي ما هما: التحقق من الإعداد بيرفض `NODE_ENV=production`
   مع `MAIL_DRIVER=log`، و`MailService` بيرمي استثناء لو حد عدّل البيئة بإيده.
2. `redact-url.ts` بيفضل شغال على كل URL بيتسجل (`token`, `code`, `signature` … → `[redacted]`).
3. الـ`ResendProvider` **مش** بيسجل جسم الطلب ولا الهيدرز: بيسجل `status` و`provider_message_id` بس.
   `last_error` بيتنقح بنفس دالة التنقيح قبل ما يتخزن.
4. الـAPI key بيتقرأ من البيئة عند التشغيل، وعمره ما بيتكتب في لوج ولا في الداتابيز ولا في رد API.

## 5. الإعداد (`.env` فقط)

```
MAIL_DRIVER=resend            # log للتطوير، resend للإنتاج
RESEND_API_KEY=re_...         # سر، في البيئة بس
MAIL_FROM="NexaDesk <no-reply@<domain>>"
MAIL_REPLY_TO=support@<domain>   # اختياري
MAIL_WORKER_ENABLED=true      # تقدر تقفله لو العامل شغال في عملية منفصلة
```

`MAIL_DRIVER=resend` من غير `RESEND_API_KEY` أو `MAIL_FROM` بيمنع التشغيل من الأول (نفس فلسفة
`env.ts`: إعداد ناقص ما يقومش).

## 6. دومين الإرسال: SPF و DKIM

قبل ما أي رسالة تخرج لعملاء حقيقيين، الدومين لازم يتوثق عند Resend. السجلات بتتضاف في DNS
وتختلف حسب اختيار عمر:

**الحالة (أ) — الدومين نفسه (`nexadesk.com`):**

| النوع | الاسم | القيمة |
|---|---|---|
| TXT | `@` | `v=spf1 include:amazonses.com ~all` (Resend بيبعت عبر SES؛ لو الدومين عنده SPF، ضيف `include` بدل ما تعمل سجل تاني) |
| TXT | `resend._domainkey` | مفتاح DKIM اللي Resend بيديه للدومين |
| MX | `send` | `feedback-smtp.<region>.amazonses.com` (priority 10) — للـbounces |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@nexadesk.com` |

**الحالة (ب) — تحت دومين (`mail.nexadesk.com` أو `send.nexadesk.com`) — الأفضل:**

| النوع | الاسم | القيمة |
|---|---|---|
| TXT | `send` | `v=spf1 include:amazonses.com ~all` |
| TXT | `resend._domainkey.send` | مفتاح DKIM |
| MX | `send.send` | `feedback-smtp.<region>.amazonses.com` (10) |
| TXT | `_dmarc.send` | `v=DMARC1; p=none; rua=mailto:dmarc@nexadesk.com` |

الدومين الفرعي بيعزل سمعة الإرسال عن بريد الشركة العادي، وده اللي بنرشحه. القيم النهائية
بتتاخد من صفحة الدومين في Resend نفسه، واللي فوق شكلها وترتيبها مش بديل عنها.
التحقق: `GET /domains` من Resend لازم يرجع `status: verified` قبل ما `MAIL_FROM` يستخدم الدومين.

## 7. إثبات التسليم قبل وجود الدومين

Resend بيسمح بالإرسال من `onboarding@resend.dev` لحساب صاحب الحساب نفسه بس. الخطوة دي بتثبت
إن المفتاح شغال والطابور بيسلم فعلاً من غير أي DNS:

1. `MAIL_DRIVER=resend`, `MAIL_FROM="NexaDesk <onboarding@resend.dev>"`.
2. دعوة عميل تجريبي على بريد صاحب الحساب.
3. لازم `email_deliveries.status = sent` و`provider_message_id` موجود، والرسالة توصل فعلاً.

بعد كده، أول ما الدومين يتوثق، بيتغير `MAIL_FROM` بس — من غير أي تغيير في الكود.

## 8. إثبات إن المسار شغال من غير مفتاح حقيقي

اتجرب فعليًا بمفتاح غير صالح عن قصد (`re_deliberately_invalid_key...`): دعوة عميل اتحطت في الطابور،
العامل خدها، Resend رفضها بـ401، والصف بقى `failed` بعد محاولة واحدة (401 مش قابلة للإعادة)،
و`last_error` = `resend 401: API key is invalid`، والتوكن مش موجود في اللوج ولا مرة.
ده بيثبت الطابور والعامل وتحويل الحالة والتنقيح. اللي لسه محتاج المفتاح الحقيقي هو التسليم نفسه.

## 9. إشعارات التسليم من Resend (webhooks)

`sent` معناها إن Resend قبل الرسالة، مش إنها وصلت. الوصول بييجي من webhook:

| الحدث | الحالة في `email_deliveries` |
|---|---|
| `email.delivered` | `delivered` + `delivered_at` |
| `email.bounced` | `bounced` + `bounced_at` |
| `email.complained` | `complained` |
| أي حدث تاني (opened/clicked/delivery_delayed) | يتأكد بـ200 ومفيش تغيير |

**المسار:** `POST /api/v1/webhooks/resend`، عام بالضرورة لأن Resend ملهاش session، فالتوقيع هو
الحارس الوحيد:

1. التوقيع زي Svix: HMAC-SHA256 على `svix-id.svix-timestamp.raw-body`، والسر في `RESEND_WEBHOOK_SECRET`
   (بيبدأ بـ`whsec_`). المقارنة بـ`timingSafeEqual`، ونافذة ٥ دقايق بس، فالطلب الملتقط ما ينفعش يتعاد.
2. الجسم بيتقرأ خام قبل أي JSON parser، لأن إعادة التسلسل بتغيّر البايتات والتوقيع ما يطابقش.
3. لو `RESEND_WEBHOOK_SECRET` مش متظبط، الـendpoint بيرفض كل حاجة (503) بدل ما يثق في أي حد بينادي.
4. الطلب ملوش tenant، والجدول تحت RLS، فالبحث عن الصف بيمشي على دالة ضيقة
   `email_delivery_by_provider_id(text)` بترجع `id` و`organization_id` بس، وبعدها التحديث جوه
   `withTenantTransaction`. مفيش أي بيانات من الـpayload بتتخزن غير الحالة والوقت.

**متجرب فعليًا:** طلب موقّع بـ`email.delivered` رجع 200 و`applied: true` والصف بقى `delivered`
و`delivered_at` اتسجل؛ ونفس الطلب بجسم متغيّر رجع 401 والصف ما اتغيرش.

## 10. اللي لسه مش موجود

- إعادة إرسال يدوية من الواجهة لفشل نهائي — دلوقتي الحالة باينة في الداتابيز، والإعادة من
  زر "إرسال دعوة جديدة" اللي موجود.
- شاشة للفريق تشوف حالات التسليم — الجدول موجود ومفهرس، مفيش واجهة عليه لسه.
