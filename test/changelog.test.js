import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { ChannelType, MessageFlags, OverwriteType, PermissionFlagsBits, PermissionOverwrites } from 'discord.js';
import { loadReleases, parseRelease } from '../src/changelog-releases.js';
import { CHANGELOG_CHANNEL_NAME, changelogEmbed, deployRelease, ensureChangelogChannel, handleChangelogCommand, publishGuildChangelog, resolveDeployInfo } from '../src/changelog.js';

test('wpisy changelogu mają datę, wersję i trzy sekcje', () => {
  const releases = loadReleases();
  assert.ok(releases.length >= 2);
  const ids = new Set();
  for (const release of releases) {
    assert.equal(parseRelease(release).id, release.id);
    assert.match(release.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(release.version);
    for (const key of ['zmienione', 'dodane', 'usuniete']) assert.ok(Array.isArray(release[key]));
    assert.equal(ids.has(release.id), false);
    ids.add(release.id);
  }
  const direct = releases.find(release => release.id === '2026.11.12-11');
  const center = releases.find(release => release.id === '2026.11.12-10');
  assert.match(direct.dodane.join(' '), /Zmień serwer/);
  assert.match(direct.zmienione.join(' '), /centrum dowodzenia/);
  assert.match(center.zmienione.join(' '), /checksPass|Łącznie|#server-control/);
  const commands = releases.find(release => release.id === '2026.12.22-komendy');
  const registration = releases.find(release => release.id === '2026.12.22-rejestracja');
  const translator = releases.find(release => release.id === '2026.12.25-tlumacz');
  const dave = releases.find(release => release.id === '2026.12.25-dave');
  const levels = releases.find(release => release.id === '2026.12.25-poziomy');
  assert.equal(commands.date, '2026-12-22');
  assert.match(commands.zmienione.join(' '), /default_member_permissions|Administrator/);
  assert.equal(registration.date, '2026-12-22');
  assert.match(registration.zmienione.join(' '), /ticket|Activity|globaln/);
  assert.equal(translator.date, '2026-12-25');
  assert.match(translator.dodane.join(' '), /\/tlumacz/);
  assert.match(translator.dodane.join(' '), /\/tlumacz-kanal/);
  assert.match(translator.dodane.join(' '), /\/tlumacz-glosowy/);
  assert.match(translator.dodane.join(' '), /flag/i);
  assert.match(translator.dodane.join(' '), /Tłumacz/);
  assert.equal(dave.date, '2026-12-25');
  assert.match(dave.dodane.join(' ') + dave.zmienione.join(' '), /DAVE|davey|0\.19\.2/);
  assert.equal(levels.date, '2026-12-25');
  assert.match(levels.zmienione.join(' '), /25 XP|25 sekund|50 × poziom/);
  assert.throws(() => parseRelease({ id: 'zly', version: '1', date: 'wczoraj', zmienione: [], dodane: [], usuniete: [] }));
});

function memoryStore() {
  const state = { changelogPosts: {} };
  return { snapshot: () => state, async update(change) { await change(state); } };
}

function guildFixture({ manage = true, existing = false, canSend = true } = {}) {
  const sent = [];
  const created = [];
  const me = { id: 'bot', permissions: { has: () => manage } };
  const everyone = { id: 'everyone' };
  const channel = existing ? {
    id: 'old', name: 'Informacja-Bot', type: ChannelType.GuildText,
    permissionsFor: () => ({ has: () => canSend }),
    send: async payload => { sent.push(payload); return { id: 'm' }; },
  } : null;
  const cache = new Map(channel ? [[channel.id, channel]] : []);
  const guild = {
    id: '123456789012345679', name: 'Strefa',
    roles: { everyone },
    members: { me },
    channels: {
      cache,
      create: async options => {
        created.push(options);
        const made = { id: 'new', name: options.name, type: options.type, permissionsFor: () => ({ has: () => true }), send: async payload => { sent.push(payload); return { id: 'm2' }; } };
        cache.set(made.id, made);
        return made;
      },
    },
  };
  return { guild, sent, created, me, everyone };
}

test('kanał informacja-bot powstaje tylko raz i jest ukryty przed wszystkimi', async () => {
  const fresh = guildFixture();
  const channel = await ensureChangelogChannel(fresh.guild, () => {});
  assert.equal(channel.name, CHANGELOG_CHANNEL_NAME);
  assert.equal(fresh.created.length, 1);
  const [overwrite] = fresh.created[0].permissionOverwrites;
  assert.equal(overwrite.id, fresh.everyone.id);
  assert.equal(overwrite.allow, undefined);
  assert.ok(overwrite.deny.includes(PermissionFlagsBits.ViewChannel));
  assert.ok(fresh.created[0].permissionOverwrites.at(-1).allow.includes(PermissionFlagsBits.SendMessages));
  const again = await ensureChangelogChannel(fresh.guild, () => {});
  assert.equal(again.id, channel.id);
  assert.equal(fresh.created.length, 1);
});

test('brak uprawnienia do kanałów jest zapisany w logu i nie przerywa startu', async () => {
  const logs = [];
  const blocked = guildFixture({ manage: false });
  const channel = await ensureChangelogChannel(blocked.guild, message => logs.push(message));
  assert.equal(channel, null);
  assert.equal(blocked.created.length, 0);
  assert.match(logs.join('\n'), /Zarządzanie kanałami/);
  const result = await publishGuildChangelog(blocked.guild, memoryStore(), message => logs.push(message));
  assert.deepEqual(result.posted, []);
});

test('istniejący kanał informacji działa bez Zarządzanie kanałami, gdy bot może pisać', async () => {
  const logs = [];
  const ready = guildFixture({ manage: false, existing: true, canSend: true });
  const channel = await ensureChangelogChannel(ready.guild, message => logs.push(message));
  assert.equal(channel.id, 'old');
  assert.match(logs.join('\n'), /Zarządzanie kanałami/);
  const store = memoryStore();
  const first = await publishGuildChangelog(ready.guild, store, { log: message => logs.push(message), deploy: null });
  assert.equal(first.posted.length, loadReleases().length);
  assert.equal(ready.sent.length, loadReleases().length);
});

test('wpis changelogu jest wysyłany raz, a restart nie dubluje embedu', async () => {
  const { guild, sent } = guildFixture();
  const store = memoryStore();
  const first = await publishGuildChangelog(guild, store, { log: () => {}, deploy: null });
  assert.deepEqual(first.posted, loadReleases().map(release => release.id).sort());
  assert.equal(sent.length, loadReleases().length);
  const embed = sent.at(-1).embeds[0].toJSON();
  assert.deepEqual(embed.fields.map(field => field.name), ['Zmienione', 'Dodane', 'Usunięte']);
  assert.match(embed.description, /^Data: \d{4}-\d{2}-\d{2}$/);
  assert.ok(Math.abs(Date.now() - Date.parse(embed.timestamp)) < 5000);
  assert.notEqual(embed.timestamp, `${embed.description.slice('Data: '.length)}T12:00:00.000Z`);
  const second = await publishGuildChangelog(guild, store, { log: () => {}, deploy: null });
  assert.deepEqual(second.posted, []);
  assert.equal(sent.length, loadReleases().length);
  assert.equal(changelogEmbed(loadReleases()[0]).toJSON().footer.text, 'informacja-bot');
});

test('timestamp ogłoszenia aktualizacji jest chwilą publikacji', () => {
  const release = loadReleases().find(entry => entry.date === '2026-11-15');
  const publishedAt = new Date('2026-11-15T19:14:00.000Z');
  const embed = changelogEmbed(release, publishedAt).toJSON();
  assert.equal(embed.title.startsWith('Aktualizacja '), true);
  assert.equal(embed.description, `Data: ${release.date}`);
  assert.equal(embed.footer.text, 'informacja-bot');
  assert.equal(Date.parse(embed.timestamp), publishedAt.getTime());
  assert.notEqual(embed.timestamp, `${release.date}T12:00:00.000Z`);
});

test('główny serwer publikuje na CHANGELOG_CHANNEL_ID i pokazuje go tylko administracji', async () => {
  const logs = [];
  const edits = [];
  const sent = [];
  const admin = { id: 'admin-role', permissions: { has: flag => flag === PermissionFlagsBits.Administrator } };
  const staff = { id: 'staff-role', permissions: { has: () => false } };
  const channel = {
    id: '1570530877379977296', name: 'admin-info', type: ChannelType.GuildText, guildId: '123456789012345679',
    permissionsFor: () => ({ has: () => true }),
    permissionOverwrites: { set: async (overwrites) => { edits.push(overwrites); } },
    send: async payload => { sent.push(payload); return { id: 'm' }; },
  };
  const guild = {
    id: '123456789012345679', name: 'Strefa',
    roles: { everyone: { id: 'everyone' }, cache: new Map([[admin.id, admin], [staff.id, staff]]) },
    members: { me: { id: 'bot', permissions: { has: () => true } } },
    channels: { cache: new Map(), fetch: async id => id === channel.id ? channel : null, create: async () => { throw new Error('nie twórz'); } },
  };
  const found = await ensureChangelogChannel(guild, { log: message => logs.push(message), primaryGuildId: guild.id, staffRoleId: staff.id, channelId: undefined });
  assert.equal(found.id, channel.id);
  assert.equal(logs.length, 0);
  const ids = edits[0].map(item => item.id);
  assert.deepEqual(ids, ['everyone', admin.id, staff.id, 'bot']);
  assert.ok(edits[0][0].deny.includes(PermissionFlagsBits.ViewChannel));
  assert.ok(edits[0][1].allow.includes(PermissionFlagsBits.ViewChannel));
  assert.ok(edits[0][2].allow.includes(PermissionFlagsBits.ViewChannel));
  const store = memoryStore();
  store.snapshot().changelogPosts[guild.id] = ['2026.11.12-10'];
  const first = await publishGuildChangelog(guild, store, { log: () => {}, primaryGuildId: guild.id, channelId: channel.id, deploy: null });
  assert.ok(first.posted.includes('2026.11.12-10'));
  assert.equal(sent.length, loadReleases().length);
  const second = await publishGuildChangelog(guild, store, { log: () => {}, primaryGuildId: guild.id, channelId: channel.id, deploy: null });
  assert.deepEqual(second.posted, []);
  assert.equal(sent.length, loadReleases().length);
  assert.equal(store.snapshot().changelogPosts[guild.id].channelId, channel.id);
});

test('główny kanał informacji publikuje nawet gdy nie da się zmienić uprawnień', async () => {
  const logs = [];
  const sent = [];
  const channel = {
    id: '1570530877379977296', name: 'admin-info', type: ChannelType.GuildText, guildId: '123456789012345679',
    permissionsFor: () => ({ has: () => true }),
    send: async payload => { sent.push(payload); return { id: 'm' }; },
  };
  const guild = {
    id: '123456789012345679', name: 'Strefa',
    roles: { everyone: { id: 'everyone' }, cache: new Map() },
    members: { me: { id: 'bot', permissions: { has: () => false } } },
    channels: { cache: new Map([[channel.id, channel]]), fetch: async id => id === channel.id ? channel : null, create: async () => { throw new Error('nie twórz'); } },
  };
  const found = await ensureChangelogChannel(guild, { log: message => logs.push(message), primaryGuildId: guild.id, channelId: channel.id });
  assert.equal(found.id, channel.id);
  assert.match(logs.join('\n'), /Zarządzanie kanałami/);
  const store = memoryStore();
  store.snapshot().changelogPosts[guild.id] = { channelId: channel.id, ids: loadReleases().map(release => release.id) };
  const result = await publishGuildChangelog(guild, store, {
    log: () => {}, primaryGuildId: guild.id, channelId: channel.id,
    deploy: { sha: '15d068ed047856887205c187c112817f0523c388', subject: 'Fix voice translator join timeout with DAVE support.', date: '2026-12-25', branch: 'main' },
  });
  assert.deepEqual(result.posted, ['deploy-15d068e']);
  assert.equal(sent.length, 1);
  assert.match(sent[0].embeds[0].toJSON().fields.find(field => field.name === 'Dodane').value, /15d068e/);
});

test('rola staff z innego serwera i niezacacheowany bot nie blokują kanału informacji', async () => {
  const logs = [];
  const fresh = guildFixture();
  fresh.guild.roles.everyone = null;
  fresh.guild.roles.cache = new Map();
  fresh.guild.members.me = null;
  fresh.guild.members.fetchMe = async () => fresh.me;
  const channel = await ensureChangelogChannel(fresh.guild, { log: message => logs.push(message), staffRoleId: '1583222255192903682' });
  assert.equal(channel.name, CHANGELOG_CHANNEL_NAME);
  assert.equal(logs.length, 0);
  assert.deepEqual(fresh.created[0].permissionOverwrites.map(item => item.id), [fresh.guild.id, fresh.me.id]);
  assert.equal(fresh.created[0].permissionOverwrites[0].type, OverwriteType.Role);
  assert.equal(fresh.created[0].permissionOverwrites[1].type, OverwriteType.Member);
  const blind = { roles: { resolve: () => null }, client: { users: { resolve: () => null } } };
  for (const overwrite of fresh.created[0].permissionOverwrites) {
    const raw = PermissionOverwrites.resolve(overwrite, blind);
    assert.equal(raw.id, overwrite.id);
    assert.equal(Number(raw.type), overwrite.type);
  }
  assert.throws(() => PermissionOverwrites.resolve({ id: fresh.me.id, allow: [PermissionFlagsBits.ViewChannel] }, blind));
});

test('bez ID kanału na obcym serwerze nadal powstaje informacja-bot', async () => {
  const fresh = guildFixture();
  const channel = await ensureChangelogChannel(fresh.guild, { primaryGuildId: '999999999999999999', channelId: '1570530877379977296' });
  assert.equal(channel.name, CHANGELOG_CHANNEL_NAME);
  assert.equal(fresh.created.length, 1);
});

test('strona aktualizacji rozdziela Zmienione, Dodane i Usunięte', () => {
  const html = fs.readFileSync(new URL('../src/panel/aktualizacje.html', import.meta.url), 'utf8');
  assert.match(html, /id="releases"/);
  assert.match(html, /Zmienione/);
  assert.match(html, /Dodane/);
  assert.match(html, /Usunięte/);
  assert.match(html, /informacja-bot/);
  const script = html.split('<script>').at(-1).split('</script>')[0];
  const elements = new Map();
  const make = tag => ({
    tag, children: [], className: '', textContent: '', dateTime: '', value: '', dataset: {},
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = [...nodes]; },
    addEventListener() {},
    setAttribute() {},
    classList: { toggle() {} },
  });
  for (const id of ['releases', 'entries', 'searchUpdates', 'resultCount', 'added', 'changed', 'removed']) elements.set(id, make(id));
  const buttons = [make('button')];
  buttons[0].dataset.filter = 'all';
  vm.runInNewContext(script, {
    window: { STREFA_RELEASES: [{ ...loadReleases().slice(0, 1)[0], usuniete: ['Stary widok'] }], STREFA_CHANGELOG: [{ type: 'dodano', area: 'bot', description: 'Test komendy', timestamp: '2026-11-01T10:00:00Z' }] },
    document: {
      getElementById: id => elements.get(id),
      createElement: make,
      querySelectorAll: () => buttons,
    },
  });
  const release = elements.get('releases').children[0];
  const headings = release.children[1].children.map(section => section.children[0].textContent);
  assert.deepEqual(headings, ['Zmienione', 'Dodane', 'Usunięte']);
  assert.equal(release.children[1].children[2].children[1].children[0].textContent, 'Stary widok');
  assert.equal(elements.get('entries').children.length, 1);
  assert.match(fs.readFileSync(new URL('../src/panel/index.html', import.meta.url), 'utf8'), /href="\/aktualizacje"/);
});

test('wdrożenie bez nowego wpisu w changelogReleases ogłasza commit raz', async () => {
  const { guild, sent } = guildFixture({ existing: true });
  const store = memoryStore();
  store.snapshot().changelogPosts[guild.id] = { channelId: 'old', ids: loadReleases().map(release => release.id) };
  const deploy = { sha: 'acea40e351ef5b3ccb4f1916f778104c9ee10f8b', subject: 'Add text and voice channel translator for 21 languages.', date: '2026-12-25', branch: 'main' };
  const first = await publishGuildChangelog(guild, store, { log: () => {}, deploy });
  assert.deepEqual(first.posted, ['deploy-acea40e']);
  assert.equal(sent.length, 1);
  const embed = sent[0].embeds[0].toJSON();
  assert.equal(embed.title, 'Aktualizacja acea40e');
  assert.match(embed.fields.find(field => field.name === 'Dodane').value, /translator for 21 languages/);
  const second = await publishGuildChangelog(guild, store, { log: () => {}, deploy });
  assert.deepEqual(second.posted, []);
  assert.equal(sent.length, 1);
  assert.ok(store.snapshot().changelogPosts[guild.id].ids.includes('deploy-acea40e'));
});

test('nowy wpis changelogReleases ma pierwszeństwo przed ogłoszeniem commita', async () => {
  const { guild, sent } = guildFixture({ existing: true });
  const store = memoryStore();
  const known = loadReleases().map(release => release.id).filter(id => id !== '2026.12.25-dave');
  store.snapshot().changelogPosts[guild.id] = { channelId: 'old', ids: known };
  const first = await publishGuildChangelog(guild, store, {
    log: () => {},
    deploy: { sha: '15d068ed047856887205c187c112817f0523c388', subject: 'Fix voice translator join timeout with DAVE support.', date: '2026-12-25' },
  });
  assert.deepEqual(first.posted, ['2026.12.25-dave']);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].embeds[0].toJSON().title, 'Aktualizacja 2026.12.25-dave');
  assert.ok(store.snapshot().changelogPosts[guild.id].ids.includes('deploy-15d068e'));
  const second = await publishGuildChangelog(guild, store, {
    log: () => {},
    deploy: { sha: '15d068ed047856887205c187c112817f0523c388', subject: 'Fix voice translator join timeout with DAVE support.', date: '2026-12-25' },
  });
  assert.deepEqual(second.posted, []);
  assert.equal(sent.length, 1);
});

test('resolveDeployInfo czyta RENDER_GIT_COMMIT i skraca SHA', () => {
  const info = resolveDeployInfo(
    { RENDER_GIT_COMMIT: '961bb5da33fa0455674a9ea052520889ae646f37', RENDER_GIT_BRANCH: 'main' },
    { gitLog: () => ({ sha: '961bb5da33fa0455674a9ea052520889ae646f37', subject: 'Unify guild slash registration', date: '2026-12-22' }) },
  );
  assert.equal(info.shortSha, '961bb5d');
  assert.equal(info.id, 'deploy-961bb5d');
  assert.equal(info.branch, 'main');
  assert.match(deployRelease(info).dodane[0], /Unify guild slash registration/);
});

test('/aktualizacja zapisuje wpis i wysyła embed na kanał informacji', async () => {
  const { guild, sent } = guildFixture({ existing: true });
  const store = { snapshot: () => ({ changelog: {}, changelogPosts: {} }), state: { changelog: {}, changelogPosts: {} }, async update(change) { await change(this.state); } };
  store.snapshot = () => store.state;
  const replies = [];
  const interaction = {
    guildId: guild.id, guild, user: { id: 'owner' },
    memberPermissions: { has: flag => flag === PermissionFlagsBits.ManageGuild },
    options: { getString: name => ({ typ: 'dodano', obszar: 'bot', opis: 'Nowa funkcja tłumacza' }[name]) },
    reply: async payload => { replies.push(payload); },
    deferReply: async () => { interaction.deferred = true; },
    editReply: async payload => { replies.push(payload); },
  };
  await handleChangelogCommand(interaction, store, { log: () => {}, deploy: null });
  assert.equal(store.state.changelog[guild.id][0].description, 'Nowa funkcja tłumacza');
  assert.equal(sent.length, 1);
  assert.match(sent[0].embeds[0].toJSON().title, /Dodano/);
  assert.match(sent[0].embeds[0].toJSON().description, /Nowa funkcja tłumacza/);
  assert.match(replies.at(-1).content, /zapisana na stronie i wysłana/);
});

test('/aktualizacja odmawia zwykłemu graczowi i przyjmuje rolę obsługi', async () => {
  const replies = [];
  const denied = {
    guildId: 'guild', guild: { id: 'guild', ownerId: 'owner' }, user: { id: 'player' },
    memberPermissions: { has: () => false }, member: { roles: { cache: { has: () => false } } },
    options: { getString: name => ({ typ: 'dodano', obszar: 'bot', opis: 'Nie wolno' }[name]) },
    reply: async payload => { replies.push(payload); },
  };
  await handleChangelogCommand(denied, { update: async () => { throw new Error('zapis'); } });
  assert.equal(replies[0].flags, MessageFlags.Ephemeral);
  assert.match(replies[0].content, /właściciel|administrator|Zarządzanie serwerem|obsługi/);
  const staffReplies = [];
  const state = { changelog: {} };
  await handleChangelogCommand({
    ...denied, user: { id: 'staff' }, member: { roles: { cache: { has: id => id === 'staff-role' } } },
    reply: async payload => { staffReplies.push(payload); },
  }, { update: async change => change(state) }, { staffRoleId: 'staff-role' });
  assert.equal(state.changelog.guild[0].description, 'Nie wolno');
  assert.match(staffReplies.at(-1).content, /zapisana/);
});
