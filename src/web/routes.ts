import type { Snowflake } from '../domain/types.js';
import { renderError } from './render.js';

/**
 * Pure routing + security preflight for the dashboard. No I/O — the server calls
 * {@link preflight} first; it either returns a terminal response (403 for a bad
 * Host, 404 for an unknown path) or a {@link DataRoute} telling the server what to
 * fetch and render. Keeping this pure makes the two security gates (Host allowlist,
 * path matching) fully contract-testable without a running server.
 */

export interface RenderResult {
  readonly status: number;
  readonly html: string;
}

export type Route =
  | { readonly kind: 'guildList' }
  | { readonly kind: 'overview'; readonly guildId: Snowflake }
  | { readonly kind: 'role'; readonly guildId: Snowflake; readonly roleId: Snowflake }
  | { readonly kind: 'member'; readonly guildId: Snowflake; readonly memberId: Snowflake }
  | { readonly kind: 'notFound' };

/** A route that requires the server to fetch data (everything except `notFound`). */
export type DataRoute = Exclude<Route, { kind: 'notFound' }>;

/** Decode one URL path segment, rejecting malformed escapes by treating them as no-match. */
function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * Match a pathname to a route. Recognised shapes:
 *   `/`                                   → guildList
 *   `/guild/:id`                          → overview
 *   `/guild/:id/role/:roleId`             → role
 *   `/guild/:id/member/:memberId`         → member
 * Anything else → notFound.
 */
export function parseRoute(pathname: string): Route {
  const raw = pathname.split('/').filter((s) => s !== '');
  if (raw.length === 0) return { kind: 'guildList' };

  const segments: string[] = [];
  for (const s of raw) {
    const decoded = decodeSegment(s);
    if (decoded === null) return { kind: 'notFound' };
    segments.push(decoded);
  }

  const [first, guildId, third, fourth] = segments;
  if (first !== 'guild' || guildId === undefined || guildId === '') return { kind: 'notFound' };

  if (segments.length === 2) return { kind: 'overview', guildId };
  if (segments.length === 4 && fourth !== undefined && fourth !== '') {
    if (third === 'role') return { kind: 'role', guildId, roleId: fourth };
    if (third === 'member') return { kind: 'member', guildId, memberId: fourth };
  }
  return { kind: 'notFound' };
}

/**
 * Host-header allowlist (anti-DNS-rebinding). Binding to 127.0.0.1 blocks the LAN,
 * but a malicious page that resolves an attacker domain to 127.0.0.1 would still
 * reach us same-origin; rejecting any Host other than loopback closes that hole.
 */
export function isAllowedHost(host: string | undefined, port: number): boolean {
  if (host === undefined) return false;
  const allowed = new Set([
    `127.0.0.1:${String(port)}`,
    `localhost:${String(port)}`,
    `[::1]:${String(port)}`,
  ]);
  return allowed.has(host);
}

export function forbidden(): RenderResult {
  return {
    status: 403,
    html: renderError(403, 'Host ヘッダが許可されていません（ローカル専用）。'),
  };
}

export function notFound(): RenderResult {
  return { status: 404, html: renderError(404, 'ページが見つかりません。') };
}

export type Preflight =
  | { readonly kind: 'respond'; readonly result: RenderResult }
  | { readonly kind: 'route'; readonly route: DataRoute };

/**
 * Run the security + routing gates. Host is checked FIRST (so even an unknown path
 * from a forbidden Host returns 403, never reflecting routing state to an attacker).
 */
export function preflight(host: string | undefined, port: number, pathname: string): Preflight {
  if (!isAllowedHost(host, port)) return { kind: 'respond', result: forbidden() };
  const route = parseRoute(pathname);
  if (route.kind === 'notFound') return { kind: 'respond', result: notFound() };
  return { kind: 'route', route };
}
