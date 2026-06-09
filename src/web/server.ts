import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { analyzeGuild } from '../analysis/analyze.js';
import { computeCommandUsable } from '../engine/command-permissions.js';
import {
  computeChannelPermissions,
  computeGuildPermissions,
} from '../engine/effective-permissions.js';
import type { GuildData, GuildDataSource } from './data-source.js';
import {
  renderError,
  renderGuildList,
  renderMember,
  renderOverview,
  renderRole,
  type Completeness,
  type DangerFilter,
  type MemberChannelPerms,
  type MemberCommandUsability,
} from './render.js';
import { preflight, type RenderResult } from './routes.js';

/**
 * The dashboard HTTP server. Pure routing/rendering lives in `routes.ts`/`render.ts`;
 * this module is the IO seam: it binds, fetches via the injected {@link GuildDataSource},
 * runs the (pure) engine/analysis, and renders. Bound to 127.0.0.1 ONLY (never
 * 0.0.0.0) — together with the Host allowlist in `preflight` that is the two-layer
 * local-only defense (auth deferred to M3.5). Coverage-excluded; smoke/E2E verified.
 */

/** Default short cache TTL — enough to spare a re-enumeration on every filter click, short enough to stay live. */
const DEFAULT_CACHE_TTL_MS = 3000;

interface CacheEntry {
  readonly at: number;
  readonly value: Promise<GuildData>;
}

/** Wrap a source with a short-TTL in-memory cache (no disk — §3.2). Caches the promise to avoid stampedes. */
function cachingSource(inner: GuildDataSource, ttlMs: number): GuildDataSource {
  const cache = new Map<string, CacheEntry>();
  const memo = (key: string, load: () => Promise<GuildData>): Promise<GuildData> => {
    const now = Date.now();
    const hit = cache.get(key);
    if (hit !== undefined && now - hit.at < ttlMs) return hit.value;
    const value = load();
    cache.set(key, { at: now, value });
    return value;
  };
  return {
    listGuilds: () => inner.listGuilds(),
    fetchGuild: (g) => memo(`g:${g}`, () => inner.fetchGuild(g)),
    fetchGuildForMember: (g, m) => memo(`m:${g}:${m}`, () => inner.fetchGuildForMember(g, m)),
  };
}

function parseFilter(raw: string | null): DangerFilter {
  return raw === 'high' || raw === 'medium' ? raw : 'all';
}

/** Per-command usability for the drilldown member: usable in any channel + channel-gated flag (M-cmd). */
function memberCommandUsability(
  data: GuildData,
  memberId: string,
): readonly MemberCommandUsability[] | undefined {
  const commands = data.commands;
  if (commands === undefined) return undefined;
  const channels = data.guild.channels;
  return commands.commands.map((c) => {
    let usableCount = 0;
    let byDefault = false;
    for (const ch of channels) {
      const r = computeCommandUsable(data.guild, commands, c.id, memberId, ch.id);
      if (r.usable) usableCount++;
      byDefault = r.byDefault; // channel-independent — the same for every channel
    }
    return {
      commandId: c.id,
      name: c.name,
      usable: usableCount > 0,
      partial: usableCount > 0 && usableCount < channels.length,
      byDefault,
    };
  });
}

function completenessOf(data: GuildData, skipped: readonly string[]): Completeness {
  return {
    complete: data.complete,
    membersUnavailable: data.membersUnavailable,
    notes: data.notes,
    skipped,
  };
}

/** discord.js raises 10007 (Unknown Member) / 10013 (Unknown User) for a departed member. */
const isUnknownMember = (e: unknown): boolean =>
  e instanceof Error && 'code' in e && (e.code === 10007 || e.code === 10013);

function send(res: ServerResponse, { status, html }: RenderResult): void {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    // Defense-in-depth: no scripts anywhere (the app emits zero JS), no sniffing, no referrer leak.
    'content-security-policy':
      "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  });
  res.end(html);
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  source: GuildDataSource,
  port: number,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const pre = preflight(req.headers.host, port, url.pathname);
  if (pre.kind === 'respond') {
    send(res, pre.result);
    return;
  }
  const route = pre.route;
  try {
    switch (route.kind) {
      case 'guildList': {
        send(res, { status: 200, html: renderGuildList(await source.listGuilds()) });
        return;
      }
      case 'overview': {
        const data = await source.fetchGuild(route.guildId);
        const analysis = analyzeGuild(data.guild, { complete: data.complete });
        send(res, {
          status: 200,
          html: renderOverview({
            guild: data.guild,
            analysis,
            completeness: completenessOf(data, analysis.skipped),
            filter: parseFilter(url.searchParams.get('danger')),
          }),
        });
        return;
      }
      case 'role': {
        const data = await source.fetchGuild(route.guildId);
        const role = data.guild.roles.find((r) => r.id === route.roleId);
        if (role === undefined) {
          send(res, { status: 404, html: renderError(404, 'ロールが見つかりません。') });
          return;
        }
        const holders = data.guild.members.filter((m) => m.roleIds.includes(role.id));
        send(res, {
          status: 200,
          html: renderRole({
            guild: data.guild,
            role,
            holders,
            membersKnown: !data.membersUnavailable,
          }),
        });
        return;
      }
      case 'member': {
        let data: GuildData;
        try {
          data = await source.fetchGuildForMember(route.guildId, route.memberId);
        } catch (e) {
          if (isUnknownMember(e)) {
            send(res, {
              status: 404,
              html: renderError(404, 'そのメンバーはサーバーにいません。'),
            });
            return;
          }
          throw e;
        }
        const member = data.guild.members.find((m) => m.userId === route.memberId);
        if (member === undefined) {
          send(res, { status: 404, html: renderError(404, 'メンバーが見つかりません。') });
          return;
        }
        const channels: MemberChannelPerms[] = data.guild.channels.map((channel) => ({
          channel,
          perms: computeChannelPermissions(data.guild, member.userId, channel.id),
        }));
        const cmdUsability = memberCommandUsability(data, member.userId);
        send(res, {
          status: 200,
          html: renderMember({
            guild: data.guild,
            member,
            guildPerms: computeGuildPermissions(data.guild, member.userId),
            channels,
            showAll: url.searchParams.get('all') === '1',
            ...(cmdUsability !== undefined ? { commands: cmdUsability } : {}),
          }),
        });
        return;
      }
    }
  } catch (e) {
    process.stderr.write(`warden web error: ${String(e)}\n`);
    send(res, { status: 500, html: renderError(500, 'サーバー内部エラーが発生しました。') });
  }
}

export interface DashboardOptions {
  readonly port: number;
  readonly cacheTtlMs?: number;
}

/** Start the dashboard, bound to loopback only. Resolves once listening. */
export function startDashboard(
  source: GuildDataSource,
  options: DashboardOptions,
): Promise<Server> {
  const cached = cachingSource(source, options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS);
  const server = createServer((req, res) => {
    void handle(req, res, cached, options.port);
  });
  return new Promise((resolve) => {
    // 127.0.0.1 ONLY — never 0.0.0.0. Loopback bind blocks the LAN; the Host allowlist blocks rebinding.
    server.listen(options.port, '127.0.0.1', () => {
      resolve(server);
    });
  });
}
