import { z } from 'zod';

const password = z
  .string()
  .min(12, 'Password must be at least 12 characters')
  .max(128)
  .refine((value) => /[a-z]/.test(value) && /[A-Z]/.test(value), 'Use upper and lower case letters')
  .refine((value) => /[0-9]/.test(value), 'Include at least one digit');

const email = z.string().trim().toLowerCase().email().max(254);

export const registerSchema = z.object({
  organizationName: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, 'Use lowercase letters, digits and dashes')
    .optional(),
  fullName: z.string().trim().min(2).max(120),
  email,
  password,
  locale: z.enum(['ar', 'en']).default('ar')
});
export type RegisterDto = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(128),
  organizationSlug: z.string().trim().toLowerCase().optional()
});
export type LoginDto = z.infer<typeof loginSchema>;

export const forgotPasswordSchema = z.object({ email });
export const resetPasswordSchema = z.object({ token: z.string().min(20).max(200), password });
export const verifyEmailSchema = z.object({ token: z.string().min(20).max(200) });
export const resendVerificationSchema = z.object({ email });
export const sessionIdSchema = z.object({ id: z.string().uuid() });
