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

// ---- P1: email OTP, requests, staff and policies ----

const emailSchema = z.string().trim().min(3).max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Invalid email');
const codeSchema = z.string().regex(/^\d{6}$/, 'Code must be 6 digits');

export const otpRequestSchema = z.object({ email: emailSchema });
export const otpVerifySchema = z.object({ email: emailSchema, code: codeSchema });
export const reauthVerifySchema = z.object({ code: codeSchema, method: z.enum(['email', 'totp']).default('email') });

export const createRequestSchema = z.object({
  kind: z.enum(['leave', 'late_arrival', 'early_leave', 'makeup']),
  leave_type: z.enum(['annual', 'sick', 'unpaid', 'comp']).optional(),
  start_date: isoDateSchema,
  end_date: isoDateSchema.optional(),
  half_day: z.enum(['am', 'pm']).nullable().optional(),
  minutes: z.number().int().optional(),
  reason: z.string().trim().max(1000).optional(),
});
export type CreateRequestBody = z.infer<typeof createRequestSchema>;

export const decisionSchema = z.object({ note: z.string().trim().max(500).optional() });
export const acknowledgeSchema = z.object({
  ack: z.enum(['acknowledged', 'disagreed']),
  note: z.string().trim().max(500).optional(),
});
export const batchApproveSchema = z.object({ ids: z.array(z.number().int().positive()).min(1).max(100) });

const roleSchema = z.enum(['employee', 'manager', 'hr', 'admin', 'director']);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

export const createUserSchema = z.object({
  email: emailSchema,
  full_name: z.string().trim().min(1).max(200),
  role: roleSchema.default('employee'),
  dept_id: z.number().int().positive().nullable().optional(),
  manager_id: z.number().int().positive().nullable().optional(),
  employee_code: optionalText(50),
  phone: optionalText(30),
  hire_date: isoDateSchema.nullable().optional(),
});
export type CreateUserBody = z.infer<typeof createUserSchema>;

export const updateUserSchema = z.object({
  full_name: z.string().trim().min(1).max(200).optional(),
  role: roleSchema.optional(),
  status: z.enum(['active', 'inactive']).optional(),
  dept_id: z.number().int().positive().nullable().optional(),
  manager_id: z.number().int().positive().nullable().optional(),
  employee_code: optionalText(50),
  phone: optionalText(30),
  hire_date: isoDateSchema.nullable().optional(),
});
export type UpdateUserBody = z.infer<typeof updateUserSchema>;

export const createDepartmentSchema = z.object({ name: z.string().trim().min(1).max(100), code: optionalText(20) });
const codeText = z.string().trim().min(1).max(30).transform((s) => s.toUpperCase());
export const clientSchema = z.object({ code: codeText, name: z.string().trim().min(1).max(200) });
export const updateClientSchema = z.object({ name: z.string().trim().min(1).max(200).optional(), is_active: z.boolean().optional() });
export const projectSchema = z.object({
  code: codeText,
  name: z.string().trim().min(1).max(200),
  description: optionalText(1000),
  client_id: z.number().int().positive().nullable().optional(),
});
export const updateProjectSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: optionalText(1000),
  client_id: z.number().int().positive().nullable().optional(),
  is_active: z.boolean().optional(),
});
export const importBodySchema = z.object({ csv: z.string().max(1_000_000) });

export const holidaySchema = z.object({ date: isoDateSchema, name: z.string().trim().min(1).max(100) });

export const leavePolicySchema = z.object({
  effective_from: isoDateSchema,
  annual_days: z.number().min(0).max(60),
  seniority_step_years: z.number().int().min(0).max(50),
  seniority_bonus_days: z.number().min(0).max(30),
  carry_over_months: z.number().int().min(0).max(24),
});

export const balanceEntrySchema = z.object({
  account: z.literal('annual_leave'),
  year: z.number().int().min(2000).max(2100),
  kind: z.enum(['opening', 'adjustment']),
  amount: z
    .number()
    .min(-100)
    .max(100)
    .refine((n) => Number.isInteger(n * 2), 'Amount must be in half days'),
  note: z.string().trim().min(1).max(500),
});

// ---- P1.2 settings (admin, authenticator confirmation required) ----------

const clockSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:MM');
export const dayKindSchema = z.enum(['full', 'half', 'off', 'alt']);

/** Turns a sign-in method (Zalo, Telegram) on or off for the company. */
export const signInSwitchSchema = z.object({ enabled: z.boolean() });

/** Telegram Mini App sign-in: the raw initData string Telegram gives the Mini App. */
export const telegramMiniAppLoginSchema = z.object({ init_data: z.string().min(1).max(8192) });

export const cutoffSchema = z.object({
  cutoff_day: z.union([z.literal('eom'), z.number().int().min(1).max(28)]),
});

export const workScheduleSchema = z
  .object({
    effective_from: isoDateSchema,
    /** 7 kinds, Monday first. */
    days: z.array(dayKindSchema).length(7),
    half_day_end: clockSchema.default('12:00'),
    alt_anchor: isoDateSchema.nullable().optional(),
  })
  .refine((s) => s.days.some((d) => d !== 'off'), { message: 'At least one working day is needed', path: ['days'] })
  .refine((s) => !s.days.includes('alt') || Boolean(s.alt_anchor), { message: 'Pick a week when the alternating day is worked', path: ['alt_anchor'] });

export const shiftSettingsSchema = z
  .object({
    start_time: clockSchema,
    end_time: clockSchema,
    break_start: clockSchema,
    break_minutes: z.number().int().min(0).max(240),
    grace_minutes: z.number().int().min(0).max(120),
  })
  .refine((s) => s.start_time < s.end_time, { message: 'End time must be after start time', path: ['end_time'] });

export const statsQuerySchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected YYYY-MM').optional(),
});
