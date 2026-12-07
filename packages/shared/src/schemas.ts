import { z } from 'zod';

/** YYYY-MM-DD that is also a real calendar date. */
export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, 'Not a real calendar date');

const dateTimeSchema = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid date-time');

export const loginRequestSchema = z.object({
  email: z.string().min(1).max(254),
  password: z.string().min(1).max(1024),
});

export const totpVerifyRequestSchema = z.object({
  code: z.string().regex(/^\d{6}$/, 'Code must be 6 digits'),
});

export const createLeaveRequestSchema = z.object({
  type: z.enum(['annual', 'sick', 'unpaid', 'comp_off']),
  start_datetime: dateTimeSchema,
  end_datetime: dateTimeSchema,
  reason: z.string().max(1000).optional(),
});

export const createTimesheetRequestSchema = z.object({
  project_id: z.number().int().positive(),
  date: isoDateSchema,
  hours: z.number().positive().max(24),
  notes: z.string().max(500).optional(),
});

export const timesheetQuerySchema = z.object({ date: isoDateSchema });

export const MAX_HISTORY_DAYS = 62;

export const attendanceHistoryQuerySchema = z
  .object({ from: isoDateSchema, to: isoDateSchema })
  .refine((q) => q.from <= q.to, { message: 'from must not be after to' })
  .refine(
    (q) => (Date.parse(`${q.to}T00:00:00Z`) - Date.parse(`${q.from}T00:00:00Z`)) / 86_400_000 < MAX_HISTORY_DAYS,
    { message: `Range must not exceed ${MAX_HISTORY_DAYS} days` }
  );

export const auditLogQuerySchema = z.object({
  entity: z.string().min(1).max(64).optional(),
  actor: z.coerce.number().int().positive().optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  before_id: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export type AuditLogQuery = z.infer<typeof auditLogQuerySchema>;
