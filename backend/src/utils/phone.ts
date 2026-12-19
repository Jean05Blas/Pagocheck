/**
 * Normalizes Peruvian mobile numbers to 9 digits (`9XXXXXXXX`).
 * Strips spaces, hyphens, parentheses, and leading `+51` / `51` country code.
 */
export function normalizePeruPhone(raw: string): string {
  const cleaned = raw.trim().replace(/[\s\-().]+/g, '');
  const withPrefix = cleaned.match(/^(?:\+?51)(9\d{8})$/);
  if (withPrefix) {
    return withPrefix[1];
  }
  return cleaned;
}

export function isValidPeruPhone(raw: string): boolean {
  const normalized = normalizePeruPhone(raw);
  return /^9\d{8}$/.test(normalized);
}
