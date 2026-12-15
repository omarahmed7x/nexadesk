/**
 * Every model that carries `organizationId` must be listed here. A unit test compares
 * this list with the Prisma schema, so a new tenant table that is forgotten fails the
 * build instead of quietly leaking across organizations (docs/04-security.md, ISO-19).
 */
export const TENANT_MODELS = [
  'Membership',
  'Role',
  'UserSession',
  'Invitation',
  'Department',
  'MembershipDepartment',
  'Customer',
  'CustomerNote',
  'CustomerAccountToken',
  'EmailDelivery',
  'StoredFile',
  'Ticket',
  'TicketMessage',
  'TicketActivity',
  'TicketCategory',
  'TicketCounter',
  'TicketAttachment',
  'TicketTag',
  'TicketTagLink',
  'SavedTicketFilter',
  'Conversation',
  'ConversationParticipant',
  'ConversationMessage',
  'ConversationReadState',
  'MessageAttachment',
  'SlaPolicy',
  'SlaTracking',
  'SlaBreach',
  'BusinessHours',
  'Holiday',
  'Notification',
  'UsageNotice',
  'CustomerSatisfaction',
  'KnowledgeCategory',
  'KnowledgeArticle',
  'ArticleTranslation',
  'ArticleFeedback',
  'KnowledgeTag',
  'Subscription',
  'SubscriptionEvent',
  'Invoice',
  'InvoiceLineItem',
  'PaymentTransaction',
  'KnowledgeArticleTag',
  'AuditLog'
] as const;

export type TenantModel = (typeof TENANT_MODELS)[number];

const TENANT_MODEL_SET: ReadonlySet<string> = new Set(TENANT_MODELS);

export function isTenantModel(model: string | undefined): model is TenantModel {
  return model !== undefined && TENANT_MODEL_SET.has(model);
}

/** Operations that read or write existing rows and therefore must be scoped. */
export const SCOPED_OPERATIONS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
  'create',
  'createMany'
]);

/** Operations where the row being created must carry the tenant id. */
export const WRITE_OPERATIONS = new Set(['create', 'createMany', 'upsert']);
