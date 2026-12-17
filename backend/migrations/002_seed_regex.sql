-- Seed initial Peru Yape & Plin bank allowlist, ignore patterns, and v1 regex rules

INSERT INTO allowed_packages (package_name, provider, cert_sha256s)
VALUES
  ('com.bcp.innovacxion.yapeapp', 'yape', '[]'::jsonb),
  ('com.bcp.bank.bcp', 'plin_bcp', '[]'::jsonb),
  ('pe.com.interbank', 'plin_ibk', '[]'::jsonb),
  ('com.bbva.nxt_peru', 'plin_bbva', '[]'::jsonb),
  ('pe.com.scotiabank.blpm.android.client', 'plin_scotia', '[]'::jsonb),
  ('pe.com.banBifBanking.icBanking.androidUI', 'plin_banbif', '[]'::jsonb)
ON CONFLICT (package_name) DO NOTHING;

INSERT INTO regex_ignore_patterns (pattern, description)
VALUES
  ('(?i)\b(enviaste|yapeaste|plineaste|pagaste|transferiste|retiraste|recargaste|promoci[oó]n|descuento|sorteo)\b', 'Ignore outgoing transfers and promotional notifications')
ON CONFLICT (pattern) DO NOTHING;

-- Version 1 rules (idempotent seed only when table is empty)
INSERT INTO regex_rules (version, provider, package_name, pattern, groups_map, priority)
SELECT * FROM (
  VALUES
    (
      1,
      'yape',
      'com.bcp.innovacxion.yapeapp',
      '(?i)^(?P<sender>.+?)\s+te\s+envi[oó]\s+un\s+pago\s+por\s+S/\s*(?P<amount>[0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?).*?c[oó]d\.?\s*(?:de\s*)?seguridad\s*(?:es)?[:\s]+(?P<security_code>[0-9]{3})',
      '{"sender":"sender","amount":"amount","security_code":"security_code"}'::jsonb,
      5
    ),
    (
      1,
      'yape',
      'com.bcp.innovacxion.yapeapp',
      '(?i)^(?P<sender>.+?)\s+te\s+envi[oó]\s+un\s+pago\s+por\s+S/\s*(?P<amount>[0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)',
      '{"sender":"sender","amount":"amount"}'::jsonb,
      10
    ),
    (
      1,
      'yape',
      'com.bcp.innovacxion.yapeapp',
      '(?i)recibiste\s+(?:un\s+)?yape\s+de\s+(?P<sender>.+?)\s+por\s+S/\s*(?P<amount>[0-9]+(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)',
      '{"sender":"sender","amount":"amount"}'::jsonb,
      20
    ),
    (
      1,
      'plin_bcp',
      'com.bcp.bank.bcp',
      '(?i)(?P<sender>.+?)\s+te\s+envi[oó]\s+(?:un\s+)?plin\s+por\s+S/\s*(?P<amount>[0-9]+(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)',
      '{"sender":"sender","amount":"amount"}'::jsonb,
      30
    ),
    (
      1,
      'plin_ibk',
      'pe.com.interbank',
      '(?i)(?:recibiste\s+un\s+plin\s+de\s+|(?P<sender>.+?)\s+te\s+pline[oó]\s+)(?:(?P<sender_alt>.+?)\s+)?por\s+S/\s*(?P<amount>[0-9]+(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)',
      '{"sender":"sender","sender_alt":"sender_alt","amount":"amount"}'::jsonb,
      40
    ),
    (
      1,
      'plin_bbva',
      'com.bbva.nxt_peru',
      '(?i)(?P<sender>.+?)\s+te\s+(?:envi[oó]|transfiri[oó])\s+(?:un\s+plin\s+)?por\s+S/\s*(?P<amount>[0-9]+(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)',
      '{"sender":"sender","amount":"amount"}'::jsonb,
      50
    ),
    (
      1,
      'plin_scotia',
      'pe.com.scotiabank.blpm.android.client',
      '(?i)(?P<sender>.+?)\s+te\s+envi[oó]\s+S/\s*(?P<amount>[0-9]+(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)\s+(?:v[ií]a\s+|por\s+)?plin',
      '{"sender":"sender","amount":"amount"}'::jsonb,
      60
    ),
    (
      1,
      'plin_banbif',
      'pe.com.banBifBanking.icBanking.androidUI',
      '(?i)(?P<sender>.+?)\s+te\s+envi[oó]\s+(?:un\s+)?plin\s+(?:de|por)\s+S/\s*(?P<amount>[0-9]+(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)',
      '{"sender":"sender","amount":"amount"}'::jsonb,
      70
    )
) AS v(version, provider, package_name, pattern, groups_map, priority)
WHERE NOT EXISTS (SELECT 1 FROM regex_rules);
