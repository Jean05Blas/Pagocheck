-- YapeVoz Multi-Tenant SaaS Schema with Row-Level Security (RLS)
-- PostgreSQL 16+

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Tenants
CREATE TABLE IF NOT EXISTS tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_name TEXT NOT NULL,
  doc_number TEXT,
  owner_phone TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'onboarding'
    CHECK (status IN ('onboarding', 'trial', 'active', 'past_due', 'suspended')),
  trial_started_at TIMESTAMPTZ,
  trial_ends_at TIMESTAMPTZ,
  settings JSONB NOT NULL DEFAULT jsonb_build_object(
    'active_hours', jsonb_build_object(
      'enabled', false,
      'days', jsonb_build_array(1,2,3,4,5,6,7),
      'start_hhmm', '07:00',
      'end_hhmm', '22:00'
    ),
    'show_security_code', false,
    'quick_pause_until', null
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Branches (SaaS multi-sucursal ready; 1 default branch in pilot)
CREATE TABLE IF NOT EXISTS branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'Principal',
  timezone TEXT NOT NULL DEFAULT 'America/Lima',
  is_default BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_branches_tenant ON branches(tenant_id);

-- 3. Registers (SaaS multi-caja ready; 1 default register in pilot)
CREATE TABLE IF NOT EXISTS registers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'Caja 1',
  is_default BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_registers_tenant ON registers(tenant_id, branch_id);

-- 4. Users (owners/managers; workers authenticate per-device without account)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'manager')),
  phone TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, phone)
);
CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id);

-- 5. Devices (owner_listener / worker_speaker)
CREATE TABLE IF NOT EXISTS devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  register_id UUID NOT NULL REFERENCES registers(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner_listener', 'worker_speaker')),
  device_name TEXT NOT NULL,
  android_id_hash TEXT NOT NULL,
  device_secret_enc TEXT,
  refresh_token_hash TEXT,
  fcm_token TEXT,
  app_version TEXT,
  os_info TEXT,
  last_seen_at TIMESTAMPTZ,
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_devices_tenant_role ON devices(tenant_id, role, is_revoked);

-- 6. Ephemeral single-use pairing codes
CREATE TABLE IF NOT EXISTS pairing_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  register_id UUID NOT NULL REFERENCES registers(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  created_by_device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 1,
  used_at TIMESTAMPTZ,
  used_by_device_id UUID REFERENCES devices(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pairing_codes_tenant ON pairing_codes(tenant_id, expires_at);

-- 7. Payments (NOTE: Yape 3-digit security_code is NEVER stored permanently in Postgres)
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  register_id UUID NOT NULL REFERENCES registers(id) ON DELETE CASCADE,
  source_device_id UUID NOT NULL REFERENCES devices(id),
  provider TEXT NOT NULL,
  amount_cents BIGINT NOT NULL CHECK (amount_cents >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'PEN',
  sender_name TEXT NOT NULL,
  has_security_code BOOLEAN NOT NULL DEFAULT FALSE,
  occurred_at_ms BIGINT NOT NULL,
  client_event_id UUID NOT NULL,
  notification_key_hash CHAR(64) NOT NULL,
  text_hash CHAR(64) NOT NULL,
  content_fingerprint CHAR(64) NOT NULL,
  is_grouped_summary BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL CHECK (
    status IN ('confirmed', 'suppressed_expired', 'suppressed_schedule', 'summary_ignored')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, client_event_id),
  UNIQUE (tenant_id, notification_key_hash, occurred_at_ms, text_hash)
);
CREATE INDEX IF NOT EXISTS idx_payments_tenant_occurred ON payments(tenant_id, occurred_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_payments_tenant_fp ON payments(tenant_id, content_fingerprint, occurred_at_ms DESC);

-- 8. Remote Regex Rules & Package Allowlist
CREATE TABLE IF NOT EXISTS allowed_packages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  package_name TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL,
  cert_sha256s JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS regex_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version INTEGER NOT NULL,
  provider TEXT NOT NULL,
  package_name TEXT NOT NULL,
  pattern TEXT NOT NULL,
  groups_map JSONB NOT NULL,
  priority INTEGER NOT NULL DEFAULT 100,
  min_app_version TEXT NOT NULL DEFAULT '1.0.0',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_regex_rules_active ON regex_rules(is_active, version DESC, priority ASC);

CREATE TABLE IF NOT EXISTS regex_ignore_patterns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pattern TEXT NOT NULL UNIQUE,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Subscriptions
CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL DEFAULT 'pilot_basic',
  status TEXT NOT NULL CHECK (status IN ('trialing', 'active', 'past_due', 'expired', 'canceled')),
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  grace_until TIMESTAMPTZ,
  payment_method TEXT NOT NULL DEFAULT 'manual_yape',
  external_ref TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_tenant ON subscriptions(tenant_id, created_at DESC);

-- 10. Audit Logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant ON audit_logs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action, created_at DESC);

-- =========================================================================
-- Row-Level Security (RLS) for strict multi-tenant isolation
-- Transactions set: SET LOCAL app.current_tenant_id = '<uuid>';
-- System/Admin contexts set: SET LOCAL app.bypass_rls = 'true';
-- =========================================================================
ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE registers ENABLE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE pairing_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'branches', 'registers', 'users', 'devices',
    'pairing_codes', 'payments', 'subscriptions', 'audit_logs'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON %I USING (
        current_setting(''app.bypass_rls'', true) = ''true''
        OR tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid
      ) WITH CHECK (
        current_setting(''app.bypass_rls'', true) = ''true''
        OR tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid
      );',
      tbl, tbl
    );
  END LOOP;
END $$;
