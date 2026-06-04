/**
 * Sets up observed-golden scenarios on a REAL test server (the bot must have
 * admin) so we can (a) read Discord's own `raw` via permissionsFor and (b) let a
 * non-admin sub-account try the actions to ground `effective`.
 *
 * Env (.env): DISCORD_TOKEN, GUILD_ID, TEST_MEMBER_ID (the sub-account's user id).
 *
 *   npm run setup-goldens -- setup <caseId>   # build one scenario, print raw + an effective checklist, leave it up
 *   npm run setup-goldens -- cleanup          # delete every wg-* role/channel and reset the test member
 *   npm run setup-goldens -- list             # list the available caseIds
 *
 * Scenarios are written against a DEFAULT @everyone (which already grants most
 * perms), so each one DENIES specific bits to create its condition.
 */
import { ChannelType, Client, Events, GatewayIntentBits, OverwriteType } from 'discord.js';

process.loadEnvFile();
const TOKEN = process.env.DISCORD_TOKEN;
const GUILD_ID = process.env.GUILD_ID;
const TEST_MEMBER_ID = process.env.TEST_MEMBER_ID;
if (!TOKEN) {
  console.error('DISCORD_TOKEN missing in .env');
  process.exit(1);
}

const PREFIX = 'wg-';

/**
 * @everyone (real defaults) already grants most perms, so conditions are made by
 * DENY. `roles` are extra roles assigned to the subject (no base perms unless
 * stated). `eval` picks the channel to measure (`thread` evaluates a child thread).
 */
const RECIPES = {
  'OBS-VIEW-DENY': {
    subject: 'member',
    roles: [],
    channel: { name: 'wg-view-deny', type: 'text' },
    overwrites: [{ target: '@everyone', allow: [], deny: ['ViewChannel'] }],
    eval: 'channel',
    effective: ['チャンネルが見えるか(見えないはず)', '何か操作できるか(できないはず)'],
  },
  'OBS-LAYERED': {
    subject: 'member',
    roles: [
      { key: 'r1', perms: [] },
      { key: 'r2', perms: [] },
    ],
    channel: { name: 'wg-layered', type: 'text' },
    overwrites: [
      { target: '@everyone', allow: [], deny: ['SendMessages'] },
      { target: 'r1', allow: ['SendMessages'], deny: [] },
      { target: 'r2', allow: [], deny: ['ReadMessageHistory'] },
      { target: 'subject', allow: ['ReadMessageHistory'], deny: [] },
    ],
    eval: 'channel',
    effective: [
      '送信できるか(r1 allow で可のはず)',
      '過去ログが見えるか(subject allow で可のはず)',
    ],
  },
  'OBS-THREAD-SEND': {
    subject: 'member',
    roles: [],
    channel: { name: 'wg-thread-parent', type: 'text' },
    overwrites: [{ target: '@everyone', allow: [], deny: ['SendMessagesInThreads'] }],
    eval: 'thread',
    effective: [
      'スレッド内で送信できるか(SMIT 拒否なので不可のはず)',
      '(親チャンネルでは)送信できるか(可のはず)',
    ],
  },
  'OBS-ADMIN': {
    subject: 'member',
    roles: [{ key: 'admin', perms: ['Administrator'] }],
    channel: { name: 'wg-admin', type: 'text' },
    overwrites: [{ target: '@everyone', allow: [], deny: ['ViewChannel', 'SendMessages'] }],
    eval: 'channel',
    effective: ['拒否上書きがあっても見えて送信できるか(Admin で可のはず)'],
  },
  'OBS-OWNER': {
    subject: 'owner',
    roles: [],
    channel: { name: 'wg-owner', type: 'text' },
    overwrites: [{ target: '@everyone', allow: [], deny: ['ViewChannel', 'SendMessages'] }],
    eval: 'channel',
    effective: ['(オーナーのあなたで)拒否上書きがあっても見えて送信できるか(可のはず)'],
  },
  'OBS-VOICE-CONNECT': {
    subject: 'member',
    roles: [],
    channel: { name: 'wg-voice-connect', type: 'voice' },
    overwrites: [{ target: '@everyone', allow: [], deny: ['Connect'] }],
    eval: 'channel',
    effective: [
      'ボイスに参加できるか(Connect 拒否なので不可のはず)',
      '★ もし参加できたら Speak/Stream/画面共有ができるか(EP-DENY-CONNECT の真偽を決める)',
    ],
  },
};

async function findCategory(guild) {
  const existing = guild.channels.cache.find(
    (c) => c.type === ChannelType.GuildCategory && c.name === 'warden-goldens',
  );
  return (
    existing ??
    (await guild.channels.create({ name: 'warden-goldens', type: ChannelType.GuildCategory }))
  );
}

function resolveOverwriteId(target, guild, roleIds, subjectId) {
  if (target === '@everyone') return { id: guild.id, type: OverwriteType.Role };
  if (target === 'subject') return { id: subjectId, type: OverwriteType.Member };
  return { id: roleIds[target], type: OverwriteType.Role };
}

async function setupOne(client, caseId) {
  const recipe = RECIPES[caseId];
  if (!recipe) throw new Error(`unknown caseId: ${caseId} (try: list)`);
  if (!GUILD_ID) throw new Error('GUILD_ID missing in .env');
  const guild = await client.guilds.fetch(GUILD_ID);

  const subjectId = recipe.subject === 'owner' ? guild.ownerId : TEST_MEMBER_ID;
  if (!subjectId) throw new Error('TEST_MEMBER_ID missing in .env (the sub-account user id)');
  const subject = await guild.members.fetch(subjectId);

  // Create the recipe's roles and assign exactly them to the test member.
  const roleIds = {};
  for (const r of recipe.roles) {
    const role = await guild.roles.create({
      name: `${PREFIX}${caseId}-${r.key}`,
      permissions: r.perms,
    });
    roleIds[r.key] = role.id;
  }
  if (recipe.subject === 'member') await subject.roles.set(Object.values(roleIds));

  const category = await findCategory(guild);
  const channel = await guild.channels.create({
    name: recipe.channel.name,
    type: recipe.channel.type === 'voice' ? ChannelType.GuildVoice : ChannelType.GuildText,
    parent: category.id,
  });
  await channel.permissionOverwrites.set(
    recipe.overwrites.map((o) => ({
      ...resolveOverwriteId(o.target, guild, roleIds, subjectId),
      allow: o.allow,
      deny: o.deny,
    })),
  );

  const evalChannel =
    recipe.eval === 'thread'
      ? await channel.threads.create({ name: 'wg-thread', autoArchiveDuration: 60 })
      : channel;
  // Re-fetch (force) so permissionsFor sees the just-assigned roles, not a stale cache.
  const freshSubject = await guild.members.fetch({ user: subjectId, force: true });
  const raw = evalChannel.permissionsFor(freshSubject);
  return { recipe, evalChannel, subjectId, rawNames: raw ? raw.toArray() : null };
}

async function setupMode(client, caseId) {
  const { recipe, evalChannel, subjectId, rawNames } = await setupOne(client, caseId);
  console.log(`\n=== ${caseId} を構築しました ===`);
  console.log(`評価チャンネル: #${evalChannel.name} (${evalChannel.id})`);
  console.log(`subject: ${recipe.subject} (${subjectId})`);
  console.log(`\n[raw] permissionsFor (実サーバーの生計算):`);
  console.log(JSON.stringify(rawNames));
  console.log(`\n[effective] サブ垢で実際に試して結果を教えてください:`);
  for (const t of recipe.effective) console.log(`  - ${t}`);
  console.log(`\n確認できたら: npm run setup-goldens -- cleanup\n`);
}

async function keepEffective(client) {
  // These 4 coexist: the test member ends holding {r1,r2} (no base perms), which
  // does not affect the no-role scenarios. ADMIN/OWNER are obvious and tested apart.
  const order = ['OBS-VIEW-DENY', 'OBS-THREAD-SEND', 'OBS-VOICE-CONNECT', 'OBS-LAYERED'];
  for (const id of order) {
    const { evalChannel } = await setupOne(client, id);
    console.log(`${id}: #${evalChannel.name} (${evalChannel.id})`);
  }
  console.log('\nサブ垢で各チャンネルを実際に試してください。終わったら cleanup。');
}

async function smokeMatrix(client) {
  if (!GUILD_ID || !TEST_MEMBER_ID) throw new Error('GUILD_ID/TEST_MEMBER_ID required in .env');
  const guild = await client.guilds.fetch(GUILD_ID);
  const parent = (await findCategory(guild)).id;
  const mk = (name, type) =>
    guild.channels.create({ name: `${PREFIX}smoke-${name}`, type, parent });
  const tryMk = async (name, type) => {
    try {
      return await mk(name, type);
    } catch (e) {
      console.log(
        `skip ${name} (${e?.rawError?.message ?? e?.message ?? String(e)}) — Community 限定`,
      );
      return null;
    }
  };

  const text = await mk('text', ChannelType.GuildText);
  await mk('voice', ChannelType.GuildVoice);
  await tryMk('stage', ChannelType.GuildStageVoice); // Community 限定
  await tryMk('forum', ChannelType.GuildForum); // Community 限定
  const thread = await text.threads.create({
    name: `${PREFIX}smoke-thread`,
    autoArchiveDuration: 60,
  });

  const member = await guild.members.fetch(TEST_MEMBER_ID);
  await member.timeout(5 * 60 * 1000, 'warden smoke');

  console.log('=== smoke matrix 配置 ===');
  console.log('member (5分 timeout):', TEST_MEMBER_ID);
  console.log('thread id:', thread.id, '(これが report に出れば fetchActiveThreads マージ成功)');
  await guild.channels.fetch();
  for (const ch of guild.channels.cache.values()) {
    if (ch.name.startsWith(`${PREFIX}smoke-`))
      console.log(`${ch.name}\t${ch.id}\t(type ${ch.type})`);
  }
}

async function auditAnomalies(client) {
  if (!GUILD_ID || !TEST_MEMBER_ID) throw new Error('GUILD_ID/TEST_MEMBER_ID required in .env');
  const guild = await client.guilds.fetch(GUILD_ID);
  const parent = (await findCategory(guild)).id;

  // AN-DEAD-ROLE: dangerous role with no members.
  await guild.roles.create({ name: 'wg-dead', permissions: ['BanMembers'] });

  // AN-ESCALATION: ManageRoles role (higher) on the sub-account + a dangerous role below it.
  const danger = await guild.roles.create({
    name: 'wg-danger-low',
    permissions: ['BanMembers'],
    position: 1,
  });
  const mod = await guild.roles.create({
    name: 'wg-mod',
    permissions: ['ManageRoles'],
    position: 3,
  });
  const sub = await guild.members.fetch(TEST_MEMBER_ID);
  await sub.roles.add(mod);

  // AN-ORPHAN-OVERWRITE: a channel overwrite for a role, then delete the role.
  const temp = await guild.roles.create({ name: 'wg-temp', position: 1 });
  const ch = await guild.channels.create({
    name: 'wg-orphan-ch',
    type: ChannelType.GuildText,
    parent,
  });
  await ch.permissionOverwrites.set([
    { id: temp.id, type: OverwriteType.Role, deny: ['ViewChannel'] },
  ]);
  await temp.delete('warden audit anomaly');

  console.log('=== audit anomalies 配置 ===');
  console.log('  wg-dead (BanMembers, 0 members) → AN-DEAD-ROLE');
  console.log(
    `  wg-mod(ManageRoles,pos3)→sub-account, wg-danger-low(BanMembers,pos1) → AN-ESCALATION (danger=${danger.id})`,
  );
  console.log('  wg-orphan-ch (孤児 role 上書き) → AN-ORPHAN-OVERWRITE');
  console.log('  @everyone 既定の危険権限 → AN-OVERBROAD');
  console.log('\nGUILD_MEMBERS インテントを有効化してから: npm run audit -- ' + GUILD_ID);
}

async function captureAll(client) {
  const out = {};
  for (const caseId of Object.keys(RECIPES)) {
    const { rawNames } = await setupOne(client, caseId);
    out[caseId] = rawNames;
    console.log(`captured ${caseId}`);
  }
  await cleanup(client);
  console.log('\n=== RAW (全ケース。実サーバーの permissionsFor) ===');
  console.log(JSON.stringify(out, null, 2));
}

async function cleanup(client) {
  if (!GUILD_ID) throw new Error('GUILD_ID missing in .env');
  const guild = await client.guilds.fetch(GUILD_ID);
  await guild.channels.fetch();
  await guild.roles.fetch();

  for (const ch of guild.channels.cache.values()) {
    if (ch.name.startsWith(PREFIX) || ch.name === 'warden-goldens') {
      await ch
        .delete('warden goldens cleanup')
        .catch((e) => console.error(`  del channel ${ch.name}:`, e?.message));
    }
  }
  for (const role of guild.roles.cache.values()) {
    if (role.name.startsWith(PREFIX)) {
      await role
        .delete('warden goldens cleanup')
        .catch((e) => console.error(`  del role ${role.name}:`, e?.message));
    }
  }
  if (TEST_MEMBER_ID) {
    const m = await guild.members.fetch(TEST_MEMBER_ID).catch(() => null);
    if (m) {
      await m.roles.set([]).catch((e) => console.error('  reset member:', e?.message));
      await m.timeout(null).catch((e) => console.error('  clear timeout:', e?.message));
    }
  }
  console.log('cleanup 完了 (wg-* と warden-goldens を削除、メンバーのロール/timeout をリセット)');
}

async function main() {
  const [mode, caseId] = process.argv.slice(2);
  if (mode === 'list') {
    console.log('caseIds:', Object.keys(RECIPES).join(', '));
    return;
  }
  const MODES = [
    'setup',
    'cleanup',
    'capture-all',
    'keep-effective',
    'smoke-matrix',
    'audit-anomalies',
  ];
  if (!MODES.includes(mode)) {
    console.log(`usage: npm run setup-goldens -- <${MODES.join(' | ')} | list>`);
    return;
  }

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  await client.login(TOKEN);
  await new Promise((resolve) => {
    client.once(Events.ClientReady, () => {
      resolve(undefined);
    });
  });
  try {
    if (mode === 'setup') await setupMode(client, caseId);
    else if (mode === 'capture-all') await captureAll(client);
    else if (mode === 'keep-effective') await keepEffective(client);
    else if (mode === 'smoke-matrix') await smokeMatrix(client);
    else if (mode === 'audit-anomalies') await auditAnomalies(client);
    else await cleanup(client);
  } finally {
    await client.destroy();
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
