import { describe, expect, it } from 'vitest';
import { fromFlagNames } from '../../src/domain/permissions.js';
import {
  CHANNEL_OVERRIDABLE_DANGEROUS,
  DANGEROUS,
  GUILD_SCOPED_DANGEROUS,
} from '../../src/analysis/findings.js';

// Compared as bigint values (independent name lists in the test) — kills list mutations
// without tripping on discord-api-types aliases (e.g. ManageGuildExpressions === ManageEmojisAndStickers).
describe('dangerous permission classification (docs/spec/anomaly-analysis.md §1)', () => {
  it('GUILD_SCOPED_DANGEROUS = exactly the perms whose guild grant a channel overwrite cannot cancel', () => {
    expect(GUILD_SCOPED_DANGEROUS).toBe(
      fromFlagNames([
        'Administrator',
        'ManageGuild',
        'ManageRoles',
        'BanMembers',
        'KickMembers',
        'ModerateMembers',
        'ManageNicknames',
        'ManageGuildExpressions',
        'ManageEvents',
        'ViewAuditLog',
      ]),
    );
  });

  it('CHANNEL_OVERRIDABLE_DANGEROUS = exactly the dangerous perms a per-channel overwrite can deny', () => {
    expect(CHANNEL_OVERRIDABLE_DANGEROUS).toBe(
      fromFlagNames([
        'ManageChannels',
        'ManageWebhooks',
        'ManageMessages',
        'ManageThreads',
        'MentionEveryone',
      ]),
    );
  });

  it('the two sets are disjoint and DANGEROUS is their union', () => {
    expect(GUILD_SCOPED_DANGEROUS & CHANNEL_OVERRIDABLE_DANGEROUS).toBe(0n);
    expect(DANGEROUS).toBe(GUILD_SCOPED_DANGEROUS | CHANNEL_OVERRIDABLE_DANGEROUS);
  });
});
