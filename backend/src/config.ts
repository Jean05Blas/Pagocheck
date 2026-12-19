import dotenv from 'dotenv';

if (!process.env.VITEST) {
  dotenv.config();
}

export interface FirebaseWebClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

const DEFAULT_FIREBASE_WEB_CONFIG: FirebaseWebClientConfig = {
  apiKey: 'AIzaSyDSb35BCEJys0lKgZziNr4pMmsyEZkbLcs',
  authDomain: 'pagocheckv1.firebaseapp.com',
  projectId: 'pagocheckv1',
  storageBucket: 'pagocheckv1.firebasestorage.app',
  messagingSenderId: '1058887186520',
  appId: '1:1058887186520:web:97211a2d9c36c36d92b22d'
};

export interface AppConfig {
  port: number;
  host: string;
  nodeEnv: string;
  storageDriver: 'postgres' | 'memory';
  databaseUrl: string;
  pgSsl: boolean;
  pgSslRejectUnauthorized: boolean;
  redisUrl: string;
  redisTlsRejectUnauthorized: boolean;
  autoMigrate: boolean;
  serveWeb: boolean;
  webDistDir?: string;
  jwtSecret: string;
  masterEncryptionKey: string;
  adminApiKey: string;
  ownerInviteCode?: string;
  adminOwnerPhones: string[];
  adminEmails: string[];
  corsOrigins: string[];
  firebaseServiceAccountJson?: string;
  firebaseProjectId: string;
  firebaseWebConfig: FirebaseWebClientConfig | null;
  trialDays: number;
  graceHours: number;
  maxWorkersPerTenant: number;
  heartbeatSweepMs: number;
  subscriptionSweepMs: number;
}

function loadFirebaseWebConfig(overrides: Partial<AppConfig>): FirebaseWebClientConfig | null {
  if ('firebaseWebConfig' in overrides) {
    return overrides.firebaseWebConfig ?? null;
  }
  if (process.env.FIREBASE_WEB_DISABLED === 'true') {
    return null;
  }
  const apiKey = process.env.FIREBASE_WEB_API_KEY;
  const authDomain = process.env.FIREBASE_WEB_AUTH_DOMAIN;
  const projectId = process.env.FIREBASE_WEB_PROJECT_ID;
  const storageBucket = process.env.FIREBASE_WEB_STORAGE_BUCKET;
  const messagingSenderId = process.env.FIREBASE_WEB_MESSAGING_SENDER_ID;
  const appId = process.env.FIREBASE_WEB_APP_ID;

  if (apiKey && authDomain && projectId && appId) {
    return {
      apiKey,
      authDomain,
      projectId,
      storageBucket: storageBucket ?? `${projectId}.firebasestorage.app`,
      messagingSenderId: messagingSenderId ?? '',
      appId
    };
  }

  return DEFAULT_FIREBASE_WEB_CONFIG;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const storageEnv = process.env.STORAGE_DRIVER === 'memory' ? 'memory' : 'postgres';
  const databaseUrl =
    overrides.databaseUrl ??
    process.env.DATABASE_URL ??
    'postgres://yapevoz:yapevoz_dev@localhost:5432/yapevoz';
  const pgSslEnv =
    process.env.PG_SSL === 'true' ||
    databaseUrl.includes('sslmode=require') ||
    databaseUrl.includes('ssl=true');

  const firebaseWebConfig = loadFirebaseWebConfig(overrides);

  return {
    port: Number(process.env.PORT ?? 3000),
    host: process.env.HOST ?? '0.0.0.0',
    nodeEnv: process.env.NODE_ENV ?? 'development',
    storageDriver: overrides.storageDriver ?? storageEnv,
    databaseUrl,
    pgSsl: overrides.pgSsl ?? pgSslEnv,
    pgSslRejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED === 'true',
    redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
    redisTlsRejectUnauthorized: process.env.REDIS_TLS_REJECT_UNAUTHORIZED === 'true',
    autoMigrate: overrides.autoMigrate ?? process.env.AUTO_MIGRATE === 'true',
    serveWeb: overrides.serveWeb ?? process.env.SERVE_WEB === 'true',
    webDistDir: overrides.webDistDir ?? (process.env.WEB_DIST_DIR || undefined),
    jwtSecret: process.env.JWT_SECRET ?? 'dev-jwt-secret-change-me-in-production-32bytes',
    masterEncryptionKey:
      process.env.MASTER_ENCRYPTION_KEY ??
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    adminApiKey: process.env.ADMIN_API_KEY ?? 'dev-admin-key-change-me',
    ownerInviteCode:
      'ownerInviteCode' in overrides
        ? overrides.ownerInviteCode
        : process.env.OWNER_INVITE_CODE || undefined,
    adminOwnerPhones:
      overrides.adminOwnerPhones ??
      (process.env.ADMIN_OWNER_PHONES ?? '')
        .split(',')
        .map((s) => s.trim().replace(/\s+/g, ''))
        .filter(Boolean),
    adminEmails:
      overrides.adminEmails ??
      (process.env.ADMIN_EMAILS ?? '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    firebaseServiceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON || undefined,
    firebaseProjectId:
      overrides.firebaseProjectId ??
      process.env.FIREBASE_PROJECT_ID ??
      firebaseWebConfig?.projectId ??
      'pagocheckv1',
    firebaseWebConfig,
    trialDays: Number(process.env.TRIAL_DAYS ?? 14),
    graceHours: Number(process.env.GRACE_HOURS ?? 48),
    maxWorkersPerTenant: Number(process.env.MAX_WORKERS_PER_TENANT ?? 5),
    heartbeatSweepMs: Number(process.env.HEARTBEAT_SWEEP_MS ?? 30000),
    subscriptionSweepMs: Number(process.env.SUBSCRIPTION_SWEEP_MS ?? 900000),
    ...overrides
  };
}
