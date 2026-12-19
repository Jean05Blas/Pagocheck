import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { createAuthHooks } from '../middleware/auth.js';
import type { RealtimeService } from '../services/realtimeService.js';
import type { BackendStore } from '../store/store.js';
import { hashPin } from '../utils/crypto.js';
import { normalizePeruPhone } from '../utils/phone.js';
import { testNotificationAgainstPattern, validateRe2Pattern } from '../utils/regexEngine.js';

const createTenantSchema = z.object({
  business_name: z.string().trim().min(2).max(120),
  owner_phone: z.string().trim().min(6).max(20),
  pin: z.string().regex(/^\d{4}$/).optional(),
  doc_number: z.string().trim().max(32).nullable().optional(),
  status: z.enum(['onboarding', 'trial', 'active', 'past_due', 'suspended']).optional()
});

const updateSubscriptionSchema = z.object({
  action: z.enum(['extend', 'activate', 'suspend', 'reactivate']),
  days: z.number().int().min(1).max(730).optional(),
  payment_ref: z.string().trim().max(120).nullable().optional(),
  plan_code: z.string().trim().max(64).optional(),
  notes: z.string().trim().max(500).nullable().optional()
});

const groupRefSchema = z.union([z.string().min(1), z.number().int().nonnegative()]);

const createRegexSchema = z.object({
  provider: z.string().trim().min(2).max(32),
  package_name: z.string().trim().min(3).max(120),
  pattern: z.string().min(1).max(1000),
  groups_map: z.record(groupRefSchema).default({
    sender: 'sender',
    amount: 'amount',
    security_code: 'security_code'
  }),
  priority: z.number().int().min(1).max(1000).default(100),
  is_active: z.boolean().optional().default(true)
});

const testRegexSchema = z.object({
  pattern: z.string().min(1).max(1000),
  groups_map: z.record(groupRefSchema).optional(),
  provider: z.string().optional(),
  text: z.string().min(1).max(1000)
});

export async function registerAdminRoutes(
  app: FastifyInstance,
  config: AppConfig,
  store: BackendStore,
  realtime: RealtimeService,
  auth: ReturnType<typeof createAuthHooks>
): Promise<void> {
  app.get('/v1/admin/overview', { preHandler: [auth.authenticateAdmin] }, async () => {
    return store.listTenantsOverview();
  });

  app.post('/v1/admin/tenants', { preHandler: [auth.authenticateAdmin] }, async (request, reply) => {
    const parsed = createTenantSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Validation error', details: parsed.error.flatten() });
    }
    try {
      const normalizedPhone = normalizePeruPhone(parsed.data.owner_phone);
      const actorId = request.auth?.email ?? request.auth?.sub ?? 'pilot_admin';
      const tenant = await store.createTenantAdmin({
        business_name: parsed.data.business_name,
        owner_phone: normalizedPhone,
        doc_number: parsed.data.doc_number ?? null,
        pin_hash: parsed.data.pin ? hashPin(parsed.data.pin) : undefined,
        status: parsed.data.status ?? 'onboarding'
      });

      await store.addAuditLog({
        tenant_id: tenant.id,
        actor_type: 'admin',
        actor_id: actorId,
        action: 'admin.tenant_created',
        metadata: { business_name: tenant.business_name, status: tenant.status },
        ip: request.ip
      });

      return reply.code(201).send(tenant);
    } catch (err: unknown) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 409) {
        return reply.code(409).send({ error: (err as Error).message });
      }
      throw err;
    }
  });

  app.post(
    '/v1/admin/tenants/:id/subscription',
    { preHandler: [auth.authenticateAdmin] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = updateSubscriptionSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Validation error', details: parsed.error.flatten() });
      }

      const result = await store.updateSubscriptionAdmin(id, {
        ...parsed.data,
        grace_hours: config.graceHours
      });
      if (!result) {
        return reply.code(404).send({ error: 'Tenant not found' });
      }

      const actorId = request.auth?.email ?? request.auth?.sub ?? 'pilot_admin';
      await store.addAuditLog({
        tenant_id: id,
        actor_type: 'admin',
        actor_id: actorId,
        action: `subscription.${parsed.data.action}`,
        metadata: {
          days: parsed.data.days ?? 30,
          payment_ref: parsed.data.payment_ref ?? null,
          new_status: result.tenant.status
        },
        ip: request.ip
      });

      // Notify connected workers/devices immediately about status change
      const devices = await store.listDevicesByTenant(id);
      const registerIds = new Set(devices.map((d) => d.register_id));
      for (const rid of registerIds) {
        await realtime.publishToRegister(id, rid, {
          type: 'subscription.status',
          emitted_at: Date.now(),
          data: {
            status: result.tenant.status,
            period_end: result.subscription.period_end
          }
        });
      }

      return reply.send(result);
    }
  );

  app.get('/v1/admin/regex-rules', { preHandler: [auth.authenticateAdmin] }, async () => {
    return store.listRegexAdmin();
  });

  app.post(
    '/v1/admin/regex-rules',
    { preHandler: [auth.authenticateAdmin] },
    async (request, reply) => {
      const parsed = createRegexSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Validation error', details: parsed.error.flatten() });
      }

      const check = validateRe2Pattern(parsed.data.pattern);
      if (!check.valid || !check.normalizedPattern) {
        return reply.code(400).send({ error: `Unsafe or invalid RE2 pattern: ${check.error}` });
      }

      const rule = await store.createRegexRule({
        ...parsed.data,
        pattern: check.normalizedPattern
      });

      const actorId = request.auth?.email ?? request.auth?.sub ?? 'pilot_admin';
      await store.addAuditLog({
        tenant_id: null,
        actor_type: 'admin',
        actor_id: actorId,
        action: 'regex.published',
        metadata: {
          rule_id: rule.id,
          version: rule.version,
          provider: rule.provider,
          package_name: rule.package_name
        },
        ip: request.ip
      });

      return reply.code(201).send(rule);
    }
  );

  app.post(
    '/v1/admin/regex-rules/test',
    { preHandler: [auth.authenticateAdmin] },
    async (request, reply) => {
      const parsed = testRegexSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Validation error', details: parsed.error.flatten() });
      }
      const bundle = await store.getRegexBundle();
      return testNotificationAgainstPattern({
        pattern: parsed.data.pattern,
        groupsMap: parsed.data.groups_map,
        text: parsed.data.text,
        ignorePatterns: bundle.ignore_patterns
      });
    }
  );

  app.get('/v1/admin/audit-logs', { preHandler: [auth.authenticateAdmin] }, async (request) => {
    const query = request.query as {
      tenant_id?: string;
      action?: string;
      limit?: string;
      offset?: string;
    };
    return store.listAuditLogs({
      tenant_id: query.tenant_id || undefined,
      action: query.action || undefined,
      limit: query.limit ? Math.min(200, Math.max(1, Number(query.limit))) : 50,
      offset: query.offset ? Math.max(0, Number(query.offset)) : 0
    });
  });
}
