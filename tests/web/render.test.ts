import { describe, expect, it } from 'vitest';
import { analyzeGuild } from '../../src/analysis/analyze.js';
import {
  renderError,
  renderGuildList,
  renderMember,
  renderOverview,
  renderRole,
  type Completeness,
} from '../../src/web/render.js';
import type { Guild } from '../../src/domain/types.js';
import { channel, guild, member, perms, role } from '../support/builders.js';

const NONE = 0n;
const COMPLETE: Completeness = {
  complete: true,
  membersUnavailable: false,
  notes: [],
  skipped: [],
};

// A guild with one high-, one medium-, and one safe-permission role, all held by the single member.
const sampleGuild = () =>
  guild({
    ownerId: 'nobody',
    everyone: perms('ViewChannel'),
    roles: [
      role('rhigh', perms('BanMembers'), 5), // guild-scoped → high
      role('rmed', perms('ManageMessages'), 4), // channel-overridable → medium
      role('rsafe', perms('AddReactions'), 3), // not dangerous
    ],
    members: [member('u1', ['rhigh', 'rmed', 'rsafe'])],
    channels: [],
  });

describe('renderOverview', () => {
  it('shows the anomaly report and danger-highlighted role-centric view', () => {
    const g = sampleGuild();
    const analysis = analyzeGuild(g, { complete: true });
    const html = renderOverview({ guild: g, analysis, completeness: COMPLETE, filter: 'all' });

    expect(html).toContain('AN-OVERBROAD'); // findings rendered
    expect(html).toContain('danger-high'); // high badge class present
    expect(html).toContain('danger-medium'); // medium badge class present
    expect(html).toContain('rhigh');
    expect(html).toContain('rmed');
    expect(html).toContain('rsafe');
    expect(html).not.toContain('role="alert"'); // complete → no degrade banner
  });

  it('danger=high filter narrows the role TABLE (anomaly report stays unfiltered)', () => {
    const g = sampleGuild();
    const analysis = analyzeGuild(g, { complete: true });
    const html = renderOverview({ guild: g, analysis, completeness: COMPLETE, filter: 'high' });

    // The role-centric table links each role; the filter drops the non-high rows.
    expect(html).toContain('/guild/g/role/rhigh');
    expect(html).not.toContain('/guild/g/role/rmed');
    expect(html).not.toContain('/guild/g/role/rsafe');
    expect(html).toContain('@everyone'); // baseline always shown
    // The anomaly report is deliberately NOT filtered — the medium finding still appears.
    expect(html).toContain('AN-OVERBROAD');
  });

  it('distinguishes the two degrade states (intent-off vs partial)', () => {
    const g = sampleGuild();
    const partialAnalysis = analyzeGuild(g, { complete: false });

    const intentOff = renderOverview({
      guild: g,
      analysis: partialAnalysis,
      completeness: {
        complete: false,
        membersUnavailable: true,
        notes: ['メンバー未取得'],
        skipped: ['AN-ESCALATION (member-aware)'],
      },
      filter: 'all',
    });
    expect(intentOff).toContain('GUILD_MEMBERS'); // intent-off heading
    expect(intentOff).toContain('AN-ESCALATION (member-aware)'); // skipped detectors listed
    expect(intentOff).toContain('異常なし'); // the "blank ≠ safe" disclaimer

    const partial = renderOverview({
      guild: g,
      analysis: partialAnalysis,
      completeness: {
        complete: false,
        membersUnavailable: false,
        notes: ['一部のチャンネルを取得できませんでした'],
        skipped: [],
      },
      filter: 'all',
    });
    expect(partial).toContain('一部のデータが未評価');
    expect(partial).not.toContain('GUILD_MEMBERS'); // NOT the intent-off message
  });

  it('shows display names with the id kept as a secondary chip (readability §2)', () => {
    const g: Guild = {
      id: 'g',
      ownerId: 'nobody',
      roles: [
        {
          id: 'g',
          permissions: perms('ViewChannel'),
          position: 0,
          name: '@everyone',
          managed: false,
        },
        {
          id: 'rid',
          permissions: perms('BanMembers'),
          position: 5,
          name: 'Moderator',
          managed: false,
        },
      ],
      members: [{ userId: 'uid', roleIds: ['rid'], displayName: 'Alice' }],
      channels: [],
    };
    const overview = renderOverview({
      guild: g,
      analysis: analyzeGuild(g, { complete: true }),
      completeness: COMPLETE,
      filter: 'all',
    });
    expect(overview).toContain('Moderator'); // name shown…
    expect(overview).toContain('rid'); // …with the id chip still present (unambiguous)

    const roleHtml = renderRole({ guild: g, role: g.roles[1]!, holders: g.members });
    expect(roleHtml).toContain('Moderator');
    expect(roleHtml).toContain('Alice'); // holder display name

    const memberHtml = renderMember({
      guild: g,
      member: g.members[0]!,
      guildPerms: perms('ViewChannel'),
      channels: [],
      showAll: false,
    });
    expect(memberHtml).toContain('Alice'); // member heading name
    expect(memberHtml).toContain('Moderator'); // held-role name resolved via guild.roles
  });

  it('falls back to the id when no name is present (degrades gracefully)', () => {
    const g = sampleGuild(); // builders set no names
    const html = renderOverview({
      guild: g,
      analysis: analyzeGuild(g, { complete: true }),
      completeness: COMPLETE,
      filter: 'all',
    });
    expect(html).toContain('/guild/g/role/rhigh'); // id-only rows still render & link
  });

  it('escapes dynamic values (XSS wiring): a role id with markup is neutralised', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      roles: [role('<script>alert(1)</script>', perms('BanMembers'), 1)],
      members: [member('u1', [])],
      channels: [],
    });
    const html = renderOverview({
      guild: g,
      analysis: analyzeGuild(g, { complete: true }),
      completeness: COMPLETE,
      filter: 'all',
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});

describe('renderRole', () => {
  it('lists every permission and links holders to their member pages', () => {
    const g = sampleGuild();
    const r = role('rhigh', perms('BanMembers', 'KickMembers'), 5);
    const html = renderRole({ guild: g, role: r, holders: [member('u1', ['rhigh'])] });
    expect(html).toContain('BanMembers');
    expect(html).toContain('KickMembers');
    expect(html).toContain('/guild/g/member/u1'); // holder link
  });

  it('labels @everyone specially and notes all members hold it', () => {
    const g = sampleGuild();
    const everyone = role('g', perms('ViewChannel'), 0);
    const html = renderRole({ guild: g, role: everyone, holders: [] });
    expect(html).toContain('@everyone');
  });

  it('does not present unknown holders as "nobody" when members are unavailable (fail-safe)', () => {
    const g = sampleGuild();
    const r = role('rhigh', perms('BanMembers'), 5);
    const html = renderRole({ guild: g, role: r, holders: [], membersKnown: false });
    expect(html).toContain('未取得'); // explicitly "unknown", not "no holders"
    expect(html).not.toContain('保持するメンバーはいません');
  });
});

describe('renderMember', () => {
  const channels = [
    {
      channel: channel('cvis', 'text'),
      perms: {
        raw: perms('ViewChannel', 'SendMessages'),
        effective: perms('ViewChannel', 'SendMessages'),
      },
    },
    {
      channel: channel('cdiff', 'voice'),
      perms: {
        raw: perms('ViewChannel', 'Connect', 'Speak'),
        effective: perms('ViewChannel', 'Connect'),
      },
    },
    {
      // no ViewChannel in effective → hidden by default
      channel: channel('chidden', 'text'),
      perms: { raw: perms('SendMessages'), effective: NONE },
    },
  ];

  it('defaults to visible channels only and notes the hidden count', () => {
    const html = renderMember({
      guild: sampleGuild(),
      member: member('u1', ['rhigh']),
      guildPerms: perms('ViewChannel', 'BanMembers'),
      channels,
      showAll: false,
    });
    expect(html).toContain('cvis');
    expect(html).toContain('cdiff');
    expect(html).not.toContain('chidden'); // hidden by default
    expect(html).toContain('非表示 1');
    expect(html).toContain('BanMembers'); // guild-level danger surfaced
    expect(html).toContain('無効化'); // raw⊋effective note on cdiff (Speak dropped)
  });

  it('?all=1 reveals the hidden channels', () => {
    const html = renderMember({
      guild: sampleGuild(),
      member: member('u1', []),
      guildPerms: perms('ViewChannel'),
      channels,
      showAll: true,
    });
    expect(html).toContain('chidden');
  });

  it('renders command usability (usable / partial / blocked + overwrite-vs-default notes)', () => {
    const html = renderMember({
      guild: sampleGuild(),
      member: member('u1', []),
      guildPerms: perms('ViewChannel'),
      channels,
      showAll: true,
      commands: [
        { commandId: 'c1', name: 'open', usable: true, partial: false, byDefault: true },
        { commandId: 'c2', name: 'gated', usable: true, partial: true, byDefault: true },
        { commandId: 'c3', name: 'locked', usable: false, partial: false, byDefault: true },
        { commandId: 'c4', name: 'viaow', usable: true, partial: false, byDefault: false },
      ],
    });
    expect(html).toContain('コマンド実行可否');
    expect(html).toContain('/open');
    expect(html).toContain('一部の ch で可'); // partial (c2)
    expect(html).toContain('不可'); // blocked (c3)
    expect(html).toContain('overwrite で許可・既定は不可'); // c4 — an allow overwrite opened it (O5-style)
    expect(html).toContain('overwrite で拒否・既定は可'); // c3 — blocked despite a permissive default
  });

  it('shows "未取得" when the source provided no commands', () => {
    const html = renderMember({
      guild: sampleGuild(),
      member: member('u1', []),
      guildPerms: perms('ViewChannel'),
      channels,
      showAll: true,
    });
    expect(html).toContain('アプリコマンドは未取得');
  });
});

describe('renderGuildList / renderError', () => {
  it('lists guilds with links', () => {
    expect(renderGuildList([{ id: 'g1' }, { id: 'g2' }])).toContain('/guild/g1');
  });

  it('renders an empty-state guild list', () => {
    expect(renderGuildList([])).toContain('表示できるギルドがありません');
  });

  it('escapes the error message and shows the status', () => {
    const html = renderError(404, '<x>');
    expect(html).toContain('404');
    expect(html).toContain('&lt;x&gt;');
    expect(html).not.toContain('<x>');
  });
});
