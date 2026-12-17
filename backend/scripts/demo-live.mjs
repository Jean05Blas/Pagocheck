import crypto from 'node:crypto';
import WebSocket from 'ws';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const ADMIN_KEY = process.env.ADMIN_API_KEY ?? 'dev-admin-key-change-me';

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function hmacSha256Hex(secret, message) {
  return crypto.createHmac('sha256', secret).update(message, 'utf8').digest('hex');
}

function signRequest(deviceId, deviceSecret, method, path, body) {
  const ts = String(Date.now());
  const nonce = crypto.randomUUID();
  const rawBody = body === undefined ? '' : JSON.stringify(body);
  const canonical = `${method.toUpperCase()}|${path}|${ts}|${nonce}|${sha256Hex(rawBody)}`;
  return {
    rawBody,
    headers: {
      'content-type': 'application/json',
      'x-device-id': deviceId,
      'x-timestamp': ts,
      'x-nonce': nonce,
      'x-signature': hmacSha256Hex(deviceSecret, canonical),
    },
  };
}

function formatTtsSpoken(eventData) {
  const soles = Math.floor(eventData.amount_cents / 100);
  const cents = eventData.amount_cents % 100;
  const providerName =
    eventData.provider === 'yape' ? 'Yape' : 'Plin';
  const amountText =
    cents === 0 ? `${soles} soles` : `${soles} soles con ${cents} céntimos`;
  // Regla de seguridad del piloto: NUNCA incluir security_code en TTS
  return `${providerName} de ${amountText}, de ${eventData.sender_name}`;
}

async function main() {
  console.log(`\n=== PRUEBA EN VIVO YAPE/PLIN (${BASE_URL}) ===\n`);

  const healthRes = await fetch(`${BASE_URL}/health`);
  const health = await healthRes.json();
  console.log('1. Backend /health:', health);

  // 2. Registrar tienda piloto
  const demoPhone = '9' + String(Date.now()).slice(-8);
  const regRes = await fetch(`${BASE_URL}/v1/auth/owner/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      business_name: 'Bodega Don Pepe (Demo)',
      owner_phone: demoPhone,
      pin: '1234',
      device_name: 'Redmi Note 13 Dueño',
      android_id_hash: `owner-demo-${Date.now()}`,
    }),
  });
  const owner = await regRes.json();
  if (!regRes.ok) throw new Error(`Error registro dueño: ${JSON.stringify(owner)}`);
  console.log('2. Dueño registrado:', {
    tenant_id: owner.tenant_id,
    device_id: owner.device_id,
  });

  // 3. Activar mostrar código de seguridad en pantalla (show_security_code = true)
  const settingsBody = {
    pin: '1234',
    active_hours: {
      enabled: false,
      days: [1, 2, 3, 4, 5, 6, 7],
      start_hhmm: '07:00',
      end_hhmm: '22:00',
    },
    show_security_code: true,
    quick_pause_until: null,
  };
  const signedSettings = signRequest(
    owner.device_id,
    owner.device_secret,
    'PATCH',
    '/v1/tenant/settings',
    settingsBody
  );
  const settingsRes = await fetch(`${BASE_URL}/v1/tenant/settings`, {
    method: 'PATCH',
    headers: {
      authorization: `Bearer ${owner.access_token}`,
      'x-owner-pin': '1234',
      ...signedSettings.headers,
    },
    body: signedSettings.rawBody,
  });
  if (!settingsRes.ok) {
    throw new Error(`Error settings: ${await settingsRes.text()}`);
  }
  console.log('3. Configuración actualizada: show_security_code = true (solo pantalla, nunca voz)');

  // 4. Generar código de vinculación y vincular Trabajador
  const pairReqBody = { pin: '1234' };
  const signedPair = signRequest(
    owner.device_id,
    owner.device_secret,
    'POST',
    '/v1/pairing-codes',
    pairReqBody
  );
  const pairCodeRes = await fetch(`${BASE_URL}/v1/pairing-codes`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${owner.access_token}`,
      ...signedPair.headers,
    },
    body: signedPair.rawBody,
  });
  const pairing = await pairCodeRes.json();
  console.log('4. Código QR/alfanumérico generado (1 uso):', pairing.code);

  const workerPairRes = await fetch(`${BASE_URL}/v1/auth/worker/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      code: pairing.code,
      device_name: 'Samsung A14 Caja',
      android_id_hash: `worker-demo-${Date.now()}`,
    }),
  });
  const worker = await workerPairRes.json();
  console.log('5. Trabajador vinculado:', {
    device_id: worker.device_id,
    business_name: worker.business_name,
  });

  // 6. Conectar Trabajador al WebSocket /v1/realtime
  const wsUrl = `${BASE_URL.replace('http://', 'ws://').replace('https://', 'wss://')}/v1/realtime?token=${worker.access_token}`;
  const ws = new WebSocket(wsUrl);
  const wsEvents = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString('utf8'));
    wsEvents.push(msg);
    if (msg.type === 'payment.new') {
      const spoken = formatTtsSpoken(msg.data);
      console.log('   [WS -> Trabajador] Evento recibido:', {
        provider: msg.data.provider,
        amount_cents: msg.data.amount_cents,
        sender_name: msg.data.sender_name,
        pantalla_codigo_seguridad: msg.data.security_code ?? null,
      });
      console.log(`   [TTS Altavoz BT] Locutando: "${spoken}" (Código oculto en audio)`);
    } else {
      console.log(`   [WS -> Trabajador] ${msg.type}:`, msg.data);
    }
  });

  await new Promise((resolve, reject) => {
    ws.on('open', resolve);
    ws.on('error', reject);
  });

  // 7. Heartbeat del dueño
  const hbRes = await fetch(`${BASE_URL}/v1/devices/heartbeat`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${owner.access_token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      battery_pct: 86,
      network_type: 'WIFI',
      nls_connected: true,
    }),
  });
  if (!hbRes.ok) throw new Error(`Error heartbeat: ${await hbRes.text()}`);
  console.log('6. Heartbeat dueño enviado (Online, batería 86%, NLS activo).');

  // 8. Simular cobro Yape con código de seguridad 482
  const nowMs = Date.now();
  const yapeBody = {
    client_event_id: crypto.randomUUID(),
    notification_key_hash: sha256Hex(`yape-sbn-${nowMs}`),
    text_hash: sha256Hex('Juan Perez te envio un pago por S/ 25.50. Cod. seguridad: 482'),
    content_fingerprint: sha256Hex('yape|2550|juan perez|482'),
    provider: 'yape',
    amount_cents: 2550,
    currency: 'PEN',
    sender_name: 'Juan Perez',
    security_code: '482',
    occurred_at_ms: nowMs,
    is_grouped_summary: false,
  };
  const signedYape = signRequest(
    owner.device_id,
    owner.device_secret,
    'POST',
    '/v1/payments/ingest',
    yapeBody
  );
  console.log('\n7. Enviando cobro Yape S/ 25.50 (código 482)...');
  const yapeRes = await fetch(`${BASE_URL}/v1/payments/ingest`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${owner.access_token}`,
      ...signedYape.headers,
    },
    body: signedYape.rawBody,
  });
  console.log('   Respuesta /ingest Yape:', await yapeRes.json());

  // 9. Simular cobro Plin Interbank
  const plinMs = Date.now();
  const plinBody = {
    client_event_id: crypto.randomUUID(),
    notification_key_hash: sha256Hex(`plin-sbn-${plinMs}`),
    text_hash: sha256Hex('Maria Lopez te plineo S/ 42.00'),
    content_fingerprint: sha256Hex('plin_ibk|4200|maria lopez|'),
    provider: 'plin_ibk',
    amount_cents: 4200,
    currency: 'PEN',
    sender_name: 'Maria Lopez',
    security_code: null,
    occurred_at_ms: plinMs,
    is_grouped_summary: false,
  };
  const signedPlin = signRequest(
    owner.device_id,
    owner.device_secret,
    'POST',
    '/v1/payments/ingest',
    plinBody
  );
  console.log('\n8. Enviando cobro Plin Interbank S/ 42.00...');
  const plinRes = await fetch(`${BASE_URL}/v1/payments/ingest`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${owner.access_token}`,
      ...signedPlin.headers,
    },
    body: signedPlin.rawBody,
  });
  console.log('   Respuesta /ingest Plin:', await plinRes.json());

  await new Promise((r) => setTimeout(r, 250));

  // 10. Verificar separación de vistas Trabajador vs Dueño
  const todayWorkerRes = await fetch(`${BASE_URL}/v1/payments/today?since_ts=0`, {
    headers: { authorization: `Bearer ${worker.access_token}` },
  });
  const todayWorker = await todayWorkerRes.json();
  console.log('\n9. Vista Trabajador (/v1/payments/today, SIN totales):', {
    cantidad_pagos: todayWorker.items?.length,
    primer_pago_codigo_en_pantalla: todayWorker.items?.[0]?.security_code ?? null,
    incluye_totales: 'today_cents' in todayWorker,
  });

  const summaryOwnerRes = await fetch(`${BASE_URL}/v1/payments/summary`, {
    headers: { authorization: `Bearer ${owner.access_token}` },
  });
  const summaryOwner = await summaryOwnerRes.json();
  console.log('10. Vista Dueño (/v1/payments/summary):', {
    today_cents: summaryOwner.today_cents,
    subscription_status: summaryOwner.subscription_status,
    trial_ends_at: summaryOwner.trial_ends_at,
  });

  // 11. Resumen Admin
  const adminOverviewRes = await fetch(`${BASE_URL}/v1/admin/overview`, {
    headers: { 'x-admin-key': ADMIN_KEY },
  });
  const adminOverview = await adminOverviewRes.json();
  console.log('11. Resumen Panel Admin (/v1/admin/overview):', adminOverview.summary);

  ws.close();
  console.log('\n=== PRUEBA COMPLETADA OK ===');
  console.log('Panel Admin disponible en: http://localhost:5173 (Key preconfigurada: dev-admin-key-change-me)\n');
}

main().catch((err) => {
  console.error('Error en demo-live:', err);
  process.exit(1);
});
