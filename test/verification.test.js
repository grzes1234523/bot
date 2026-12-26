import test from 'node:test';
import assert from 'node:assert/strict';
import { Collection, PermissionFlagsBits } from 'discord.js';
import { createFeatureHandlers } from '../src/features.js';
import { createGuildRuntimes } from '../src/guild-runtime.js';
import {
  VERIFY_CUSTOM_ID,
  assignUnverifiedOnJoin,
  handleVerificationButton,
  isVerificationButton,
} from '../src/verification.js';

function role(id, name, extra = {}) {
  return { id, name, managed: false, position: extra.position ?? 1, editable: extra.editable ?? true, ...extra };
}

function fixture(options = {}) {
  const verified = options.verified === undefined ? role('role-verified', '✅ Członek', { position: 2 }) : options.verified;
  const unverified = options.unverified === undefined ? role('role-unverified', '❌ Niezweryfikowany', { position: 1 }) : options.unverified;
  const roles = new Collection();
  if (verified) roles.set(verified.id, verified);
  if (unverified) roles.set(unverified.id, unverified);
  for (const extra of options.extraRoles ?? []) roles.set(extra.id, extra);
  const memberRoles = new Collection((options.memberRoleIds ?? []).map(id => [id, roles.get(id) ?? role(id, id)]));
  const assigned = [];
  const removed = [];
  const replies = [];
  const member = {
    id: 'user',
    roles: {
      cache: memberRoles,
      add: async value => {
        const item = typeof value === 'string' ? roles.get(value) : value;
        assigned.push(item.id);
        memberRoles.set(item.id, item);
      },
      remove: async value => {
        const item = typeof value === 'string' ? roles.get(value) : value;
        removed.push(item.id);
        memberRoles.delete(item.id);
      },
    },
  };
  if (options.addError) member.roles.add = async () => { throw Object.assign(new Error('Missing Permissions'), { code: 50013 }); };
  const bot = {
    permissions: { has: flag => options.botHasManageRoles !== false && (flag === PermissionFlagsBits.ManageRoles || flag === PermissionFlagsBits.Administrator || Array.isArray(flag)) },
    roles: { highest: { position: options.botPosition ?? 10 } },
  };
  const guild = {
    id: 'guild',
    members: {
      me: bot,
      fetchMe: async () => bot,
      fetch: async () => member,
    },
    roles: {
      cache: roles,
      fetch: async id => (id ? roles.get(id) ?? null : roles),
    },
  };
  const state = {
    verification: {
      roleId: options.roleId === undefined ? verified?.id ?? null : options.roleId,
      unverifiedRoleId: options.unverifiedRoleId === undefined ? unverified?.id ?? null : options.unverifiedRoleId,
    },
    autoChannels: { createdIds: [] },
  };
  const store = {
    snapshot: () => structuredClone(state),
    update: async change => change(state),
    refresh: async () => { store.refreshed = (store.refreshed ?? 0) + 1; return store.snapshot(); },
  };
  const interaction = {
    customId: options.customId ?? VERIFY_CUSTOM_ID,
    guildId: 'guild',
    guild,
    channelId: 'channel',
    user: { id: 'user' },
    member,
    deferred: false,
    replied: false,
    deferReply: async () => { interaction.deferred = true; },
    reply: async payload => { interaction.replied = true; replies.push(payload); },
    editReply: async payload => { replies.push(payload); },
  };
  return { assigned, removed, replies, member, guild, state, store, interaction, verified, unverified };
}

async function click(options = {}) {
  const f = fixture(options);
  const handlers = createFeatureHandlers({
    client: { user: { id: 'bot' } },
    cfg: { guildId: 'guild', clientId: '123' },
    featureStore: f.store,
  });
  await handlers.button(f.interaction);
  return f;
}

test('przycisk weryfikacji rozpoznaje aktualne i starsze customId', () => {
  assert.equal(isVerificationButton('strefa:verify:confirm'), true);
  assert.equal(isVerificationButton('strefa:verify'), true);
  assert.equal(isVerificationButton('verify:confirm'), true);
  assert.equal(isVerificationButton('strefa:ticket:open'), false);
});

test('kliknięcie nadaje rolę, zdejmuje niezweryfikowanego i od razu odracza odpowiedź', async () => {
  const f = await click({ memberRoleIds: ['role-unverified'] });
  assert.equal(f.interaction.deferred, true);
  assert.equal(f.store.refreshed, 1);
  assert.deepEqual(f.assigned, ['role-verified']);
  assert.deepEqual(f.removed, ['role-unverified']);
  assert.match(f.replies.at(-1).content, /Weryfikacja zakończona/);
});

test('starszy przycisk verify:confirm też nadaje rolę', async () => {
  const f = await click({ customId: 'verify:confirm', unverified: null, unverifiedRoleId: null });
  assert.deepEqual(f.assigned, ['role-verified']);
  assert.match(f.replies.at(-1).content, /Weryfikacja zakończona/);
});

test('pusta konfiguracja znajduje rolę Członek po nazwie', async () => {
  const f = await click({ roleId: null, unverifiedRoleId: null, memberRoleIds: ['role-unverified'] });
  assert.equal(f.state.verification.roleId, 'role-verified');
  assert.equal(f.state.verification.unverifiedRoleId, 'role-unverified');
  assert.deepEqual(f.assigned, ['role-verified']);
  assert.deepEqual(f.removed, ['role-unverified']);
});

test('nieaktualne ID roli spada na wyszukiwanie po nazwie Gracz', async () => {
  const gracz = role('role-gracz', '🎮 Gracz', { position: 2 });
  const f = await click({
    verified: null,
    unverified: null,
    extraRoles: [gracz],
    roleId: 'stale-role',
    unverifiedRoleId: null,
  });
  assert.equal(f.state.verification.roleId, 'role-gracz');
  assert.deepEqual(f.assigned, ['role-gracz']);
});

test('brak roli i brak dopasowania po nazwie zwraca czytelną diagnostykę', async () => {
  const f = await click({ verified: null, unverified: null, roleId: null, unverifiedRoleId: null });
  assert.deepEqual(f.assigned, []);
  assert.match(f.replies.at(-1).content, /nie jest jeszcze skonfigurowana/);
});

test('rola wyżej niż bot nie jest nadawana i użytkownik dostaje powód', async () => {
  const f = await click({ verified: role('role-verified', 'Członek', { position: 20 }), botPosition: 10, unverified: null, unverifiedRoleId: null });
  assert.deepEqual(f.assigned, []);
  assert.match(f.replies.at(-1).content, /wyżej|hierarch/i);
});

test('brak Manage Roles kończy się komunikatem zamiast ciszy', async () => {
  const f = await click({ botHasManageRoles: false, unverified: null, unverifiedRoleId: null });
  assert.deepEqual(f.assigned, []);
  assert.match(f.replies.at(-1).content, /Zarządzanie rolami/);
});

test('błąd Discord 50013 wraca do użytkownika z kodem', async () => {
  const f = await click({ addError: true, unverified: null, unverifiedRoleId: null });
  assert.match(f.replies.at(-1).content, /50013/);
});

test('osoba z rolą i bez niezweryfikowanego dostaje informację, że już jest zweryfikowana', async () => {
  const f = await click({ memberRoleIds: ['role-verified'], unverified: null, unverifiedRoleId: null });
  assert.deepEqual(f.assigned, []);
  assert.match(f.replies.at(-1).content, /Masz już rolę/);
});

test('dołączenie nadaje rolę niezweryfikowanego, a botów pomija', async () => {
  const f = fixture({ memberRoleIds: [] });
  const member = { id: 'newbie', guild: f.guild, user: { bot: false }, roles: f.member.roles };
  const result = await assignUnverifiedOnJoin(member, { featureStore: f.store });
  assert.equal(result.assigned, true);
  assert.deepEqual(f.assigned, ['role-unverified']);
  assert.equal(f.assigned.includes('role-verified'), false);
  const botJoin = await assignUnverifiedOnJoin({ ...member, user: { bot: true } }, { featureStore: f.store });
  assert.equal(botJoin.reason, 'bot_or_missing_guild');
});

test('runtime nie gubi przycisku weryfikacji, gdy guildId jest tylko w guild.id', async () => {
  const f = fixture({ unverified: null, unverifiedRoleId: null });
  const client = { guilds: { cache: new Collection([['guild', f.guild]]) } };
  const runtimes = createGuildRuntimes({
    client,
    cfg: { guildId: 'guild', clientId: '123' },
    featureStore: { snapshot: () => ({ ...f.store.snapshot(), autoChannels: { createdIds: [] }, tickets: { panels: [] } }), update: f.store.update, refresh: f.store.refresh },
    applicationStore: {},
  });
  const interaction = { ...f.interaction, guildId: undefined };
  await runtimes.features.button(interaction);
  assert.deepEqual(f.assigned, ['role-verified']);
});

test('handleVerificationButton działa bez wcześniejszego reply', async () => {
  const f = fixture({ unverified: null, unverifiedRoleId: null });
  await handleVerificationButton(f.interaction, {
    featureStore: f.store,
    defer: async interaction => { interaction.deferred = true; },
    reply: async (interaction, content) => { interaction.replied = true; f.replies.push({ content }); },
  });
  assert.equal(f.interaction.deferred, true);
  assert.match(f.replies.at(-1).content, /Weryfikacja zakończona/);
});
