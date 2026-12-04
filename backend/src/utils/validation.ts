import { URL } from 'url';

export const VALID_CLOUD_PROVIDERS = [
  'aws',
  'gcp',
  'azure',
  'digitalocean',
  'baremetal',
  'other',
] as const;

export const VALID_ENVIRONMENTS = ['production', 'staging', 'development'] as const;

export const VALID_METRIC_NAMES = [
  'cpu',
  'memory',
  'disk',
  'network_errors',
  'tcp_connections',
  'ssl_days',
] as const;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '[::1]',
  'metadata.google.internal',
  'metadata.goog',
]);

/**
 * Validates whether a string is a properly formatted RFC 4122 UUID.
 */
export function isValidUuid(value: string): boolean {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

/**
 * Checks if an IPv4 address falls into loopback, link-local (AWS/GCP/Azure IMDS), or private RFC1918 ranges.
 */
function isPrivateOrLinkLocalIpv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4) return false;
  const octets = parts.map((p) => Number(p));
  if (octets.some((o) => Number.isNaN(o) || o < 0 || o > 255)) return false;

  const [a, b] = octets;
  if (a === 127 || a === 0) return true; // Loopback / "this" network
  if (a === 169 && b === 254) return true; // Cloud metadata & link-local
  if (a === 10) return true; // RFC1918 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
  if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
  return false;
}

/**
 * Validates an external HTTP/HTTPS URL against malformed syntax, embedded credentials,
 * and SSRF targets (loopback, link-local IMDS, and private network ranges).
 */
export function validateExternalUrl(
  rawUrl: string,
  options: { allowPrivate?: boolean } = {}
): { valid: boolean; normalizedUrl?: string; error?: string } {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false, error: 'URL must be a non-empty string.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, error: 'Malformed URL syntax. Expected https://example.com' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Unsupported URL scheme. Only http:// and https:// are permitted.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'URLs must not embed username or password credentials.' };
  }

  const hostname = parsed.hostname.toLowerCase();
  const allowPrivate = options.allowPrivate ?? process.env.ALLOW_PRIVATE_PROBES === 'true';

  if (!allowPrivate) {
    if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.internal') || hostname.endsWith('.local')) {
      return { valid: false, error: `Target host "${hostname}" is blocked by SSRF policy.` };
    }
    if (isPrivateOrLinkLocalIpv4(hostname)) {
      return { valid: false, error: `Private or link-local IP "${hostname}" is blocked by SSRF policy.` };
    }
  }

  return { valid: true, normalizedUrl: parsed.toString() };
}

/**
 * Normalizes and deduplicates monitored item metadata tags.
 */
export function sanitizeTags(rawTags: unknown, maxTags = 12): string[] {
  if (!Array.isArray(rawTags)) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (const tag of rawTags) {
    if (typeof tag !== 'string') continue;
    const normalized = tag.trim().toLowerCase().replace(/[^a-z0-9-_.:/]/g, '').slice(0, 32);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      cleaned.push(normalized);
      if (cleaned.length >= maxTags) break;
    }
  }
  return cleaned;
}
