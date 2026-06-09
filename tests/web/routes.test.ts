import { describe, expect, it } from 'vitest';
import {
  isAllowedHost,
  parseRoute,
  preflight,
  type Preflight,
  type Route,
} from '../../src/web/routes.js';

const PORT = 8787;

describe('parseRoute', () => {
  it.each<[string, Route]>([
    ['/', { kind: 'guildList' }],
    ['/guild/123', { kind: 'overview', guildId: '123' }],
    ['/guild/123/role/456', { kind: 'role', guildId: '123', roleId: '456' }],
    ['/guild/123/member/789', { kind: 'member', guildId: '123', memberId: '789' }],
    // trailing slash / empty segments tolerated
    ['/guild/123/', { kind: 'overview', guildId: '123' }],
  ])('matches %s', (path, expected) => {
    expect(parseRoute(path)).toEqual(expected);
  });

  it.each<string>([
    '/guild', // missing id
    '/guild/', // missing id
    '/guild/123/role', // missing role id
    '/guild/123/member', // missing member id
    '/guild/123/foo/456', // unknown sub-resource
    '/guild/123/role/456/extra', // too many segments
    '/nonsense',
  ])('rejects %s as notFound', (path) => {
    expect(parseRoute(path)).toEqual({ kind: 'notFound' });
  });

  it('decodes percent-encoded segments', () => {
    expect(parseRoute('/guild/%41')).toEqual({ kind: 'overview', guildId: 'A' });
  });

  it('treats a malformed percent-escape as notFound (never throws)', () => {
    expect(parseRoute('/guild/%')).toEqual({ kind: 'notFound' });
  });
});

describe('isAllowedHost (anti-DNS-rebinding)', () => {
  it('accepts only loopback hosts on the exact port', () => {
    expect(isAllowedHost('127.0.0.1:8787', PORT)).toBe(true);
    expect(isAllowedHost('localhost:8787', PORT)).toBe(true);
    expect(isAllowedHost('[::1]:8787', PORT)).toBe(true);
  });

  it('rejects foreign hosts, wrong ports, port-less hosts, and undefined', () => {
    expect(isAllowedHost('evil.example.com:8787', PORT)).toBe(false);
    expect(isAllowedHost('127.0.0.1:9999', PORT)).toBe(false);
    expect(isAllowedHost('127.0.0.1', PORT)).toBe(false);
    expect(isAllowedHost(undefined, PORT)).toBe(false);
  });
});

describe('preflight (Host gate before routing)', () => {
  const result = (p: Preflight): { status: number } | { route: string } =>
    p.kind === 'respond' ? { status: p.result.status } : { route: p.route.kind };

  it('returns 403 for a forbidden Host even on an unknown path (no routing leak)', () => {
    expect(result(preflight('evil.example.com:8787', PORT, '/guild/1'))).toEqual({ status: 403 });
    expect(result(preflight('evil.example.com:8787', PORT, '/garbage'))).toEqual({ status: 403 });
  });

  it('returns 404 for an unknown path on an allowed Host', () => {
    expect(result(preflight('127.0.0.1:8787', PORT, '/garbage'))).toEqual({ status: 404 });
  });

  it('routes a known path on an allowed Host', () => {
    expect(result(preflight('127.0.0.1:8787', PORT, '/'))).toEqual({ route: 'guildList' });
    expect(result(preflight('localhost:8787', PORT, '/guild/1'))).toEqual({ route: 'overview' });
    expect(result(preflight('127.0.0.1:8787', PORT, '/guild/1/member/2'))).toEqual({
      route: 'member',
    });
  });

  it('forbidden/notFound responses carry an HTML body', () => {
    const forbiddenResp = preflight('evil:1', PORT, '/');
    const notFoundResp = preflight('127.0.0.1:8787', PORT, '/garbage');
    expect(forbiddenResp.kind).toBe('respond');
    expect(notFoundResp.kind).toBe('respond');
    if (forbiddenResp.kind === 'respond') expect(forbiddenResp.result.html).toContain('403');
    if (notFoundResp.kind === 'respond') expect(notFoundResp.result.html).toContain('404');
  });
});
