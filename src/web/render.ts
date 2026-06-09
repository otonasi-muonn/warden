import {
  has,
  intersect,
  NONE,
  PermissionFlagsBits,
  subtract,
  toFlagNames,
  type PermissionName,
  type PermissionSet,
} from '../domain/permissions.js';
import type { Channel, Guild, Member, Role, Snowflake } from '../domain/types.js';
import type { ChannelPermissions } from '../engine/effective-permissions.js';
import type { GuildRef } from './data-source.js';
import {
  CHANNEL_OVERRIDABLE_DANGEROUS,
  DANGEROUS,
  GUILD_SCOPED_DANGEROUS,
  type AnalysisResult,
  type Finding,
  type Severity,
} from '../analysis/findings.js';
import { escapeHtml } from './escape.js';

/**
 * Pure HTML renderers: domain objects + already-computed engine/analysis results →
 * HTML strings. NO I/O and NO engine calls (the server precomputes and passes results
 * in), so every function here is deterministic and contract-testable. Every dynamic
 * value goes through {@link escapeHtml} — the XSS defense lives in `escape.ts` (heavy
 * gate); these functions are responsible only for *calling* it on every interpolation.
 */

const esc = escapeHtml;
/** Encode a value for use inside a URL path/query, then it is still attribute-escaped at the call site. */
const enc = (value: string): string => encodeURIComponent(value);

/**
 * "<name> <id>" when a display name is known, else just "<id>". Names make the
 * dashboard readable (§2); the id chip stays so every row is still unambiguous and
 * the view degrades gracefully to ids when a name is absent.
 */
function labelWithId(name: string | undefined, id: Snowflake): string {
  return name !== undefined && name !== ''
    ? `<strong>${esc(name)}</strong> <code class="muted">${esc(id)}</code>`
    : `<code>${esc(id)}</code>`;
}

const { ViewChannel } = PermissionFlagsBits;

const SEVERITY_ORDER: readonly Severity[] = ['high', 'medium', 'low'];
const SEVERITY_LABEL: Record<Severity, string> = { high: 'HIGH', medium: 'MEDIUM', low: 'LOW' };

const CSS = `
:root { color-scheme: light dark; }
body { font: 14px/1.5 system-ui, sans-serif; margin: 0; }
header { background: #1f2937; color: #fff; padding: .6rem 1rem; }
header a { color: #fff; text-decoration: none; font-weight: 700; }
main { padding: 1rem; max-width: 960px; }
h1 { font-size: 1.3rem; } h2 { font-size: 1.1rem; margin-top: 1.6rem; }
table { border-collapse: collapse; width: 100%; } td, th { border-bottom: 1px solid #ddd; padding: .35rem .5rem; text-align: left; vertical-align: top; }
.pos { color: #888; width: 3rem; }
code { background: #00000010; padding: 0 .25rem; border-radius: 3px; }
.badge { display: inline-block; padding: 0 .4rem; border-radius: 3px; font-size: .8rem; margin: .1rem 0; }
.danger-high { background: #b91c1c; color: #fff; }
.danger-medium { background: #b45309; color: #fff; }
.safe { background: #00000012; }
.muted { color: #777; } .ok { color: #15803d; }
.row-high td { background: #b91c1c10; } .row-medium td { background: #b4530910; }
.findings { list-style: none; padding-left: 0; } .findings li { margin: .4rem 0; }
.sev-high h3 { color: #b91c1c; } .sev-medium h3 { color: #b45309; } .sev-low h3 { color: #555; }
.msg { color: #444; } .perms { color: #555; }
.banner { border-left: 4px solid; padding: .6rem .8rem; margin: .8rem 0; }
.banner-members-unavailable { border-color: #b45309; background: #b4530910; }
.banner-partial { border-color: #6b7280; background: #6b728010; }
.filters a { margin-right: .6rem; }
`;

function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
<header><a href="/">warden</a> <span class="muted">権限ダッシュボード（閲覧専用）</span></header>
<main>
${body}
</main>
</body>
</html>`;
}

// Permission rendering -------------------------------------------------------

/** A single permission name as a severity-coloured badge. */
function badgeFor(name: PermissionName): string {
  const bit = PermissionFlagsBits[name];
  const cls =
    (bit & GUILD_SCOPED_DANGEROUS) !== NONE
      ? 'danger-high'
      : (bit & CHANNEL_OVERRIDABLE_DANGEROUS) !== NONE
        ? 'danger-medium'
        : 'safe';
  return `<span class="badge ${cls}">${esc(name)}</span>`;
}

/** Compact: dangerous permissions as badges + a count of the remaining safe ones. */
function compactBadges(perms: PermissionSet): string {
  const dangerous = toFlagNames(intersect(perms, DANGEROUS));
  const safeCount = toFlagNames(subtract(perms, DANGEROUS)).length;
  if (dangerous.length === 0 && safeCount === 0) return '<span class="muted">(権限なし)</span>';
  const badges = dangerous.map(badgeFor).join(' ');
  const safe = safeCount > 0 ? `<span class="muted">＋その他 ${String(safeCount)}</span>` : '';
  return [badges, safe].filter((s) => s !== '').join(' ');
}

/** Full: every permission as a badge (used on the role detail page). */
function fullBadges(perms: PermissionSet): string {
  const all = toFlagNames(perms);
  if (all.length === 0) return '<span class="muted">(権限なし)</span>';
  return all.map(badgeFor).join(' ');
}

/** The highest danger tier a role carries, or `null` if it holds nothing dangerous. */
function roleSeverity(perms: PermissionSet): Severity | null {
  if (intersect(perms, GUILD_SCOPED_DANGEROUS) !== NONE) return 'high';
  if (intersect(perms, CHANNEL_OVERRIDABLE_DANGEROUS) !== NONE) return 'medium';
  return null;
}

// Overview page --------------------------------------------------------------

/** Snapshot completeness, carried through to the UI so blank ≠ "no anomalies". */
export interface Completeness {
  readonly complete: boolean;
  /** The full member list could not be enumerated (GUILD_MEMBERS intent off) — degraded view. */
  readonly membersUnavailable: boolean;
  /** Human-readable reasons the view is degraded. */
  readonly notes: readonly string[];
  /** Analysis detectors that did not run (from `AnalysisResult.skipped`). */
  readonly skipped: readonly string[];
}

export type DangerFilter = 'all' | 'high' | 'medium';

export interface OverviewArgs {
  readonly guild: Guild;
  readonly analysis: AnalysisResult;
  readonly completeness: Completeness;
  readonly filter: DangerFilter;
}

/** The 2-state degrade banner: distinguishes "members unavailable (intent off)" from "partial data". */
function renderBanner(c: Completeness): string {
  if (c.complete && c.notes.length === 0) return '';
  const cls = c.membersUnavailable ? 'banner-members-unavailable' : 'banner-partial';
  const heading = c.membersUnavailable
    ? 'メンバー未取得（GUILD_MEMBERS インテント無効）— ロール／@everyone のみ評価しました'
    : '一部のデータが未評価です';
  const notes =
    c.notes.length > 0 ? `<ul>${c.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
  const skipped =
    c.skipped.length > 0
      ? `<p class="muted">未評価の検出器: ${c.skipped.map(esc).join(' / ')}</p>`
      : '';
  return `<div class="banner ${cls}" role="alert">
<strong>${esc(heading)}</strong>
${notes}${skipped}
<p class="muted">空欄は「異常なし」を意味しません（未評価の可能性があります）。</p>
</div>`;
}

function renderFinding(f: Finding): string {
  const perms =
    f.permissions.length > 0
      ? ` <span class="perms">[${f.permissions.map(esc).join(', ')}]</span>`
      : '';
  return `<li><code>${esc(f.ruleId)}</code> ${f.targetIds.map(esc).join(' / ')}${perms}<br><span class="msg">${esc(f.message)}</span></li>`;
}

function renderFindings(analysis: AnalysisResult): string {
  if (analysis.findings.length === 0) {
    return '<p class="ok">検出された異常はありません。</p>';
  }
  return SEVERITY_ORDER.map((sev) => {
    const group = analysis.findings.filter((f) => f.severity === sev);
    if (group.length === 0) return '';
    const items = group.map(renderFinding).join('');
    return `<section class="sev-${sev}"><h3>${SEVERITY_LABEL[sev]}（${String(group.length)}）</h3><ul class="findings">${items}</ul></section>`;
  }).join('');
}

function roleRow(guild: Guild, role: Role, label: string): string {
  const sev = roleSeverity(role.permissions);
  const rowClass = sev !== null ? `row-${sev}` : '';
  const href = `/guild/${enc(guild.id)}/role/${enc(role.id)}`;
  // `label` (e.g. "@everyone") overrides the data name; otherwise use the role's own name.
  const display = label !== '' ? label : role.name;
  return `<tr class="${rowClass}"><td class="pos">${String(role.position)}</td><td><a href="${esc(href)}">${labelWithId(display, role.id)}</a></td><td>${compactBadges(role.permissions)}</td></tr>`;
}

function matchesFilter(role: Role, filter: DangerFilter): boolean {
  return filter === 'all' || roleSeverity(role.permissions) === filter;
}

function filterLink(
  guild: Guild,
  filter: DangerFilter,
  current: DangerFilter,
  text: string,
): string {
  const href =
    filter === 'all' ? `/guild/${enc(guild.id)}` : `/guild/${enc(guild.id)}?danger=${filter}`;
  return current === filter
    ? `<strong>${esc(text)}</strong>`
    : `<a href="${esc(href)}">${esc(text)}</a>`;
}

function renderRoleTable(guild: Guild, filter: DangerFilter): string {
  const everyone = guild.roles.find((r) => r.id === guild.id);
  const others = guild.roles
    .filter((r) => r.id !== guild.id && matchesFilter(r, filter))
    .sort((a, b) => b.position - a.position);
  // `@everyone` is the baseline everyone inherits — always shown, regardless of filter.
  const everyoneRow = everyone ? roleRow(guild, everyone, '@everyone') : '';
  const rows = others.map((r) => roleRow(guild, r, '')).join('');
  const filters = `<p class="filters">危険度フィルタ: ${filterLink(guild, 'all', filter, 'すべて')}${filterLink(guild, 'high', filter, 'HIGH のみ')}${filterLink(guild, 'medium', filter, 'MEDIUM のみ')}</p>`;
  return `${filters}<table><thead><tr><th>位置</th><th>ロール</th><th>権限</th></tr></thead><tbody>${everyoneRow}${rows}</tbody></table>`;
}

export function renderOverview(args: OverviewArgs): string {
  const { guild } = args;
  const body = `<h1>ギルド <code>${esc(guild.id)}</code> 概要</h1>
${renderBanner(args.completeness)}
<h2>異常レポート</h2>
${renderFindings(args.analysis)}
<h2>ロール中心ビュー</h2>
${renderRoleTable(guild, args.filter)}`;
  return layout(`概要 ${guild.id}`, body);
}

// Role detail page -----------------------------------------------------------

export interface RoleArgs {
  readonly guild: Guild;
  readonly role: Role;
  readonly holders: readonly Member[];
  /** False when the member list could not be enumerated (intent off) — holders are UNKNOWN, not empty. */
  readonly membersKnown?: boolean;
}

export function renderRole(args: RoleArgs): string {
  const { guild, role } = args;
  const isEveryone = role.id === guild.id;
  const heading = isEveryone ? '@everyone' : `ロール ${labelWithId(role.name, role.id)}`;
  const holders = isEveryone
    ? '<p class="muted">@everyone はすべてのメンバーが保持します。</p>'
    : args.membersKnown === false
      ? '<p class="muted">メンバー一覧は未取得です（GUILD_MEMBERS インテント無効）。保持メンバーは判定できません。</p>'
      : args.holders.length === 0
        ? '<p class="muted">このロールを保持するメンバーはいません。</p>'
        : `<ul>${args.holders
            .map(
              (m) =>
                `<li><a href="/guild/${enc(guild.id)}/member/${enc(m.userId)}">${labelWithId(m.displayName, m.userId)}</a></li>`,
            )
            .join('')}</ul>`;
  const body = `<p><a href="/guild/${enc(guild.id)}">← 概要へ</a></p>
<h1>${heading}</h1>
<p class="muted">位置 ${String(role.position)}</p>
<h2>権限</h2>
<p>${fullBadges(role.permissions)}</p>
<h2>保持メンバー</h2>
${holders}`;
  return layout(`ロール ${role.id}`, body);
}

// Member drilldown page ------------------------------------------------------

export interface MemberChannelPerms {
  readonly channel: Channel;
  readonly perms: ChannelPermissions;
}

/** Per-command usability for the drilldown member (M-cmd). Precomputed by the server. */
export interface MemberCommandUsability {
  readonly commandId: Snowflake;
  readonly name: string;
  /** Usable in at least one channel (command-permission-wise). */
  readonly usable: boolean;
  /** Usable in some channels but not all — i.e. the command is channel-gated. */
  readonly partial: boolean;
  /** Usable by `default_member_permissions` alone (overwrites ignored). */
  readonly byDefault: boolean;
}

export interface MemberArgs {
  readonly guild: Guild;
  readonly member: Member;
  /** Guild-level permissions (no overwrites) — `computeGuildPermissions`. */
  readonly guildPerms: PermissionSet;
  readonly channels: readonly MemberChannelPerms[];
  /** When false (default), only channels the member can actually see are listed. */
  readonly showAll: boolean;
  /** Command usability (M-cmd). Absent when the source could not read commands. */
  readonly commands?: readonly MemberCommandUsability[];
}

function renderMemberCommands(commands: readonly MemberCommandUsability[]): string {
  if (commands.length === 0)
    return '<p class="muted">（このギルドにアプリコマンドはありません）</p>';
  const rows = commands
    .map((c) => {
      const status = !c.usable
        ? '<span class="badge danger-high">不可</span>'
        : c.partial
          ? '<span class="badge danger-medium">一部の ch で可</span>'
          : '<span class="badge safe">可</span>';
      // Surface the overwrite-vs-default insight (e.g. an allow overwrite opening a "0" gate — O5).
      const note =
        c.usable && !c.byDefault
          ? ' <span class="muted">（overwrite で許可・既定は不可）</span>'
          : !c.usable && c.byDefault
            ? ' <span class="muted">（overwrite で拒否・既定は可）</span>'
            : '';
      return `<tr><td>${labelWithId(`/${c.name}`, c.commandId)}</td><td>${status}${note}</td></tr>`;
    })
    .join('');
  return `<table><thead><tr><th>コマンド</th><th>実行可否</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function channelRow(mc: MemberChannelPerms): string {
  const hiddenDiff = subtract(mc.perms.raw, mc.perms.effective);
  const note =
    hiddenDiff !== NONE
      ? ` <span class="muted">（実効で無効化: ${String(toFlagNames(hiddenDiff).length)}）</span>`
      : '';
  return `<tr><td>${labelWithId(mc.channel.name, mc.channel.id)} <span class="muted">(${esc(mc.channel.type)})</span></td><td>${compactBadges(mc.perms.effective)}${note}</td></tr>`;
}

export function renderMember(args: MemberArgs): string {
  const { guild, member } = args;
  const visible = args.showAll
    ? args.channels
    : args.channels.filter((mc) => has(mc.perms.effective, ViewChannel));
  const hiddenCount = args.channels.length - visible.length;
  const toggle = args.showAll
    ? `<a href="/guild/${enc(guild.id)}/member/${enc(member.userId)}">可視チャンネルのみ表示</a>`
    : `<a href="/guild/${enc(guild.id)}/member/${enc(member.userId)}?all=1">すべてのチャンネルを表示（非表示 ${String(hiddenCount)}）</a>`;
  const roleName = (id: Snowflake): string | undefined =>
    guild.roles.find((r) => r.id === id)?.name;
  const roles =
    member.roleIds.length === 0
      ? '<span class="muted">(なし)</span>'
      : member.roleIds
          .map(
            (id) =>
              `<a href="/guild/${enc(guild.id)}/role/${enc(id)}">${labelWithId(roleName(id), id)}</a>`,
          )
          .join(' ');
  const rows = visible.map(channelRow).join('');
  const body = `<p><a href="/guild/${enc(guild.id)}">← 概要へ</a></p>
<h1>メンバー ${labelWithId(member.displayName, member.userId)}</h1>
<h2>ギルドレベル権限</h2>
<p>${compactBadges(args.guildPerms)}</p>
<h2>保持ロール</h2>
<p>${roles}</p>
<h2>チャンネル別 実効権限</h2>
<p class="filters">${toggle}</p>
<table><thead><tr><th>チャンネル</th><th>実効権限</th></tr></thead><tbody>${rows}</tbody></table>
<h2>コマンド実行可否</h2>
${args.commands === undefined ? '<p class="muted">（アプリコマンドは未取得）</p>' : renderMemberCommands(args.commands)}`;
  return layout(`メンバー ${member.userId}`, body);
}

// Guild list + error pages ---------------------------------------------------

export function renderGuildList(guilds: readonly GuildRef[]): string {
  const body =
    guilds.length === 0
      ? '<h1>warden</h1><p class="muted">表示できるギルドがありません。</p>'
      : `<h1>ギルド一覧</h1><ul>${guilds
          .map((g) => `<li><a href="/guild/${enc(g.id)}">${labelWithId(g.name, g.id)}</a></li>`)
          .join('')}</ul>`;
  return layout('warden', body);
}

export function renderError(status: number, message: string): string {
  const body = `<h1>${String(status)}</h1><p>${esc(message)}</p><p><a href="/">トップへ</a></p>`;
  return layout(String(status), body);
}
