-- Migration 003: Superadmin support, Owner Web Sessions, idempotent migration tracking & performance indexes

CREATE TABLE IF NOT EXISTS schema_migrations (
  filename TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS is_superadmin BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE pairing_codes
  ALTER COLUMN created_by_device_id DROP NOT NULL;

ALTER TABLE pairing_codes
  ADD COLUMN IF NOT EXISTS created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS web_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  register_id UUID NOT NULL REFERENCES registers(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash TEXT,
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  revoked_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_web_sessions_tenant ON web_sessions(tenant_id, is_revoked);
CREATE INDEX IF NOT EXISTS idx_web_sessions_refresh ON web_sessions(refresh_token_hash);
CREATE INDEX IF NOT EXISTS idx_tenants_status_trial ON tenants(status, trial_ends_at);
CREATE INDEX IF NOT EXISTS idx_subscriptions_tenant_period ON subscriptions(tenant_id, period_end DESC);

ALTER TABLE web_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_web_sessions ON web_sessions;
CREATE POLICY tenant_isolation_web_sessions ON web_sessions
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
  );
