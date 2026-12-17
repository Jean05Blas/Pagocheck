import { RE2JS, type Matcher } from 're2js';

export interface RegexValidationResult {
  valid: boolean;
  error?: string;
  normalizedPattern?: string;
}

export interface RegexTestResult {
  matched: boolean;
  ignored?: boolean;
  is_grouped_summary?: boolean;
  amount_cents?: number;
  sender_name?: string;
  security_code?: string | null;
  groups?: Record<string, string>;
  error?: string;
}

const GROUPED_SUMMARY_PATTERNS = [
  '(?i)tienes\\s+[0-9]+\\s+(?:yapes?|plins?|pagos?|notificaciones?)\\s+nuev',
  '(?i)[0-9]+\\s+nuevas?\\s+notificaciones?\\s+de\\s+(?:yape|plin)'
];

export function validateRe2Pattern(rawPattern: string): RegexValidationResult {
  if (!rawPattern || rawPattern.length > 1000) {
    return { valid: false, error: 'Pattern must be between 1 and 1000 characters' };
  }
  try {
    const normalized = rawPattern.includes('(?<')
      ? RE2JS.translateRegExp(rawPattern)
      : rawPattern;
    RE2JS.compile(normalized);
    return { valid: true, normalizedPattern: normalized };
  } catch (err: unknown) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Invalid RE2 regular expression'
    };
  }
}

export function parseAmountToCents(rawAmount: string): number | null {
  const cleaned = rawAmount.replace(/,/g, '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const [intPart, decPart = ''] = cleaned.split('.');
  const soles = Number.parseInt(intPart, 10);
  const cents = Number.parseInt(decPart.padEnd(2, '0'), 10);
  if (!Number.isFinite(soles) || !Number.isFinite(cents)) return null;
  return soles * 100 + cents;
}

function extractGroup(matcher: Matcher, ref: string | number | undefined): string | null {
  if (ref === undefined || ref === null) return null;
  if (typeof ref === 'number') {
    if (ref >= 0 && ref <= matcher.groupCount()) {
      return matcher.group(ref);
    }
    return null;
  }
  if (/^\d+$/.test(ref)) {
    const idx = Number.parseInt(ref, 10);
    if (idx >= 0 && idx <= matcher.groupCount()) {
      return matcher.group(idx);
    }
    return null;
  }
  const namedMap = matcher.namedGroups ?? {};
  if (Object.prototype.hasOwnProperty.call(namedMap, ref)) {
    return matcher.group(ref);
  }
  return null;
}

export function testNotificationAgainstPattern(params: {
  pattern: string;
  groupsMap?: Record<string, string | number>;
  text: string;
  ignorePatterns?: string[];
}): RegexTestResult {
  const input = params.text.slice(0, 600);

  for (const ign of params.ignorePatterns ?? []) {
    try {
      const reIgn = RE2JS.compile(ign);
      if (reIgn.test(input)) {
        return { matched: false, ignored: true };
      }
    } catch {
      // Ignore malformed ignore pattern
    }
  }

  for (const gp of GROUPED_SUMMARY_PATTERNS) {
    const reSummary = RE2JS.compile(gp);
    if (reSummary.test(input)) {
      return { matched: false, is_grouped_summary: true };
    }
  }

  const check = validateRe2Pattern(params.pattern);
  if (!check.valid || !check.normalizedPattern) {
    return { matched: false, error: check.error ?? 'Invalid pattern' };
  }

  try {
    const compiled = RE2JS.compile(check.normalizedPattern);
    const matcher = compiled.matcher(input);
    if (!matcher.find()) {
      return { matched: false };
    }

    const groups: Record<string, string> = {};
    const namedMap = matcher.namedGroups ?? {};
    for (const name of Object.keys(namedMap)) {
      const val = matcher.group(name);
      if (val !== null) groups[name] = val.trim();
    }
    for (let i = 1; i <= matcher.groupCount(); i++) {
      const val = matcher.group(i);
      if (val !== null) groups[String(i)] = val.trim();
    }

    const gMap: Record<string, string | number> = params.groupsMap ?? {
      sender: 'sender',
      amount: 'amount',
      security_code: 'security_code'
    };

    const rawSender =
      extractGroup(matcher, gMap.sender ?? 'sender') ??
      extractGroup(matcher, gMap.sender_alt ?? 'sender_alt') ??
      extractGroup(matcher, 1) ??
      '';
    const rawAmount =
      extractGroup(matcher, gMap.amount ?? 'amount') ??
      extractGroup(matcher, 2) ??
      '';
    const rawSec = extractGroup(matcher, gMap.security_code ?? 'security_code');

    const amount_cents = rawAmount ? parseAmountToCents(rawAmount) ?? undefined : undefined;

    return {
      matched: true,
      is_grouped_summary: false,
      amount_cents,
      sender_name: rawSender.trim() || undefined,
      security_code: rawSec ? rawSec.trim() : null,
      groups
    };
  } catch (err: unknown) {
    return {
      matched: false,
      error: err instanceof Error ? err.message : 'Regex evaluation error'
    };
  }
}
