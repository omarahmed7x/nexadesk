import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';
import { PrismaService } from '../src/database/prisma.service';

const password = 'Str0ngPassword!x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
}

describe('Knowledge base (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sent: MailMessage[] = [];
  let owner: Session;
  let categoryId: string;

  const server = () => app.getHttpServer();
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const registerOwner = async (label: string): Promise<Session> => {
    const email = `${label}-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `${label} ${stamp}`, fullName: 'Owner', email, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    return (await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200)).body as Session;
  };
  const auth = () => ({ Authorization: `Bearer ${owner.accessToken}` });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({
        send: async (message: MailMessage) => {
          sent.push(message);
        }
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);
    owner = await registerOwner('kb-owner');
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('creates a category and refuses a second one with the same name', async () => {
    const created = await request(server())
      .post('/api/v1/knowledge/categories')
      .set(auth())
      .send({ name: 'الفواتير والمدفوعات' })
      .expect(201);
    categoryId = created.body.id as string;
    expect(created.body.slug).toBeTruthy();

    const clash = await request(server())
      .post('/api/v1/knowledge/categories')
      .set(auth())
      .send({ name: 'الفواتير والمدفوعات' })
      .expect(409);
    expect(clash.body.error.code).toBe('KB_CATEGORY_EXISTS');

    const list = await request(server()).get('/api/v1/knowledge/categories').set(auth()).expect(200);
    expect((list.body as Array<{ id: string }>).map((row) => row.id)).toContain(categoryId);
  });

  it('creates an article with its first language as a draft', async () => {
    const created = await request(server())
      .post('/api/v1/knowledge/articles')
      .set(auth())
      .send({
        title: 'إزاي أطلب استرجاع مبلغ',
        content: 'افتح صفحة الفواتير، اختار الفاتورة، واضغط طلب استرجاع.',
        locale: 'ar',
        categoryId
      })
      .expect(201);
    expect(created.body.status).toBe('draft');
    expect(created.body.translations).toHaveLength(1);
    expect(created.body.translations[0].status).toBe('draft');
    expect(created.body.translations[0].locale).toBe('ar');
  });

  it('publishes one language and leaves the other a draft', async () => {
    const article = await request(server())
      .post('/api/v1/knowledge/articles')
      .set(auth())
      .send({ title: 'How to change the invoice address', content: 'Open settings and edit the billing address.', locale: 'en' })
      .expect(201);
    const id = article.body.id as string;

    await request(server())
      .patch(`/api/v1/knowledge/articles/${id}/translations`)
      .set(auth())
      .send({ locale: 'ar', title: 'تغيير عنوان الفاتورة', content: 'افتح الإعدادات وعدّل عنوان الفوترة.' })
      .expect(200);

    const published = await request(server())
      .post(`/api/v1/knowledge/articles/${id}/publish`)
      .set(auth())
      .send({ locale: 'ar' })
      .expect(200);
    const translations = published.body.translations as Array<{ locale: string; status: string }>;
    expect(translations.find((row) => row.locale === 'ar')?.status).toBe('published');
    expect(translations.find((row) => row.locale === 'en')?.status).toBe('draft');
    expect(published.body.status).toBe('published');
    expect(published.body.publishedAt).not.toBeNull();
  });

  it('records feedback and hides the article from another organization', async () => {
    const article = await request(server())
      .post('/api/v1/knowledge/articles')
      .set(auth())
      .send({ title: 'مشكلة في تسجيل الدخول', content: 'جرّب إعادة تعيين كلمة المرور.', locale: 'ar' })
      .expect(201);
    const id = article.body.id as string;

    await request(server())
      .post(`/api/v1/knowledge/articles/${id}/feedback`)
      .set(auth())
      .send({ isHelpful: true, comment: 'حلّت المشكلة', locale: 'ar' })
      .expect(201);

    const other = await registerOwner('kb-other');
    const hidden = await request(server())
      .get(`/api/v1/knowledge/articles/${id}`)
      .set('Authorization', `Bearer ${other.accessToken}`)
      .expect(404);
    expect(hidden.body.error.code).toBe('KB_ARTICLE_NOT_FOUND');
  });

  it('soft-deletes an article and frees its slug for a new one', async () => {
    const created = await request(server())
      .post('/api/v1/knowledge/articles')
      .set(auth())
      .send({ title: 'تحديث بيانات الشركة', content: 'من صفحة الإعدادات.', locale: 'ar', slug: 'company-details' })
      .expect(201);
    const id = created.body.id as string;

    await request(server()).delete(`/api/v1/knowledge/articles/${id}`).set(auth()).expect(200);

    const gone = await request(server()).get(`/api/v1/knowledge/articles/${id}`).set(auth()).expect(404);
    expect(gone.body.error.code).toBe('KB_ARTICLE_NOT_FOUND');

    const listed = await request(server()).get('/api/v1/knowledge/articles').set(auth()).expect(200);
    expect((listed.body as Array<{ id: string }>).some((row) => row.id === id)).toBe(false);

    // The partial unique index releases the slug, so the same slug can be used again.
    await request(server())
      .post('/api/v1/knowledge/articles')
      .set(auth())
      .send({ title: 'تحديث بيانات الشركة', content: 'نسخة جديدة.', locale: 'ar', slug: 'company-details' })
      .expect(201);
  });
});
