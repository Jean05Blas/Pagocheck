import type { FastifyInstance } from 'fastify';
import type { createAuthHooks } from '../middleware/auth.js';
import type { BackendStore } from '../store/store.js';

export async function registerRegexRoutes(
  app: FastifyInstance,
  store: BackendStore,
  auth: ReturnType<typeof createAuthHooks>
): Promise<void> {
  app.get('/v1/regex-rules', { preHandler: [auth.authenticateJwt] }, async (request) => {
    const query = request.query as { since_version?: string };
    const sinceVersion = Number(query.since_version ?? 0) || 0;
    return store.getRegexBundle(sinceVersion);
  });
}
