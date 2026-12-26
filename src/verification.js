import { PermissionFlagsBits } from 'discord.js';

export const VERIFY_CUSTOM_ID = 'strefa:verify:confirm';
const VERIFY_CUSTOM_IDS = new Set([
  VERIFY_CUSTOM_ID,
  'strefa:verify',
  'strefa:verification',
  'strefa:verification:confirm',
  'verify',
  'verify:confirm',
  'verification:confirm',
]);
const VERIFIED_ROLE_KEYS = ['zweryfikowany', 'zweryfikowana', 'verified', 'czlonek', 'member', 'gracz'];
const UNVERIFIED_ROLE_KEYS = ['niezweryfikowany', 'niezweryfikowana', 'unverified', 'oczekujacy', 'oczekujaca'];

export function foldName(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[łŁ]/g, 'l')
    .toLocaleLowerCase('pl')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

export function isVerificationButton(customId) {
  const id = String(customId ?? '');
  return VERIFY_CUSTOM_IDS.has(id) || id.startsWith('strefa:verify');
}

export function verificationLog(level, event, fields = {}) {
  const details = Object.entries(fields)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}=${value}`)
    .join(' ');
  const line = `verification ${event}${details ? ` ${details}` : ''}`;
  if (level === 'warn') console.warn(line);
  else console.log(line);
}

function roleValues(roles) {
  if (!roles) return [];
  if (Array.isArray(roles)) return roles;
  if (typeof roles.values === 'function') return [...roles.values()];
  return [];
}

function pickNamedRole(roles, keys, guildId) {
  const list = roleValues(roles).filter(role => role?.id && role.id !== guildId && !role.managed);
  for (const key of keys) {
    const exact = list.find(role => foldName(role.name) === key);
    if (exact) return exact;
  }
  for (const key of keys) {
    const partial = list.find(role => foldName(role.name).includes(key));
    if (partial) return partial;
  }
  return null;
}

async function loadRoles(guild) {
  if (typeof guild?.roles?.fetch === 'function') {
    const fetched = await guild.roles.fetch().catch(() => null);
    if (fetched) return fetched;
  }
  return guild?.roles?.cache ?? null;
}

async function fetchRole(guild, roleId) {
  if (!roleId) return null;
  const cached = guild?.roles?.cache?.get?.(roleId) ?? guild?.roles?.cache?.get?.(String(roleId));
  if (cached) return cached;
  if (typeof guild?.roles?.fetch !== 'function') return null;
  return guild.roles.fetch(roleId).catch(() => null);
}

export function botCanAssignRole(botMember, role) {
  if (!role) return { ok: false, reason: 'missing_role' };
  if (role.managed) return { ok: false, reason: 'managed_role' };
  const permissions = botMember?.permissions;
  const canManage = Boolean(
    permissions?.has?.(PermissionFlagsBits.Administrator) || permissions?.has?.(PermissionFlagsBits.ManageRoles),
  );
  if (!canManage) return { ok: false, reason: 'missing_manage_roles' };
  const highest = botMember?.roles?.highest?.position;
  if (typeof role.position === 'number' && typeof highest === 'number' && role.position >= highest) {
    return { ok: false, reason: 'hierarchy' };
  }
  if (role.editable === false) return { ok: false, reason: 'not_editable' };
  return { ok: true };
}

function assignFailureMessage(reason) {
  if (reason === 'missing_manage_roles') return 'Bot nie może nadać roli weryfikacji, bo nie ma uprawnienia Zarządzanie rolami.';
  if (reason === 'hierarchy' || reason === 'not_editable') return 'Bot nie może nadać roli weryfikacji, bo ta rola jest wyżej albo na równi z rolą bota. Przesuń rolę bota wyżej.';
  if (reason === 'managed_role') return 'Skonfigurowana rola weryfikacji jest zarządzana przez integrację i bot nie może jej nadać.';
  return 'Nie można nadać roli weryfikacji. Administracja musi sprawdzić rolę, uprawnienia i hierarchię bota.';
}

function discordErrorCode(error) {
  return error?.code ?? error?.rawError?.code ?? error?.status ?? 'unknown';
}

export async function resolveVerificationRoles(guild, settings = {}) {
  const roles = await loadRoles(guild);
  const guildId = guild?.id;
  let verified = await fetchRole(guild, settings.roleId);
  let verifiedSource = verified ? 'config' : null;
  if (!verified) {
    verified = pickNamedRole(roles, VERIFIED_ROLE_KEYS, guildId);
    verifiedSource = verified ? 'name' : null;
  }
  let unverified = await fetchRole(guild, settings.unverifiedRoleId);
  let unverifiedSource = unverified ? 'config' : null;
  if (!unverified) {
    unverified = pickNamedRole(roles, UNVERIFIED_ROLE_KEYS, guildId);
    unverifiedSource = unverified ? 'name' : null;
  }
  if (unverified && verified && unverified.id === verified.id) {
    unverified = null;
    unverifiedSource = null;
  }
  return { verified, unverified, verifiedSource, unverifiedSource };
}

async function persistResolvedRoles(featureStore, resolved, settings) {
  const nextRoleId = resolved.verified?.id ?? settings.roleId ?? null;
  const nextUnverifiedId = resolved.unverified?.id ?? settings.unverifiedRoleId ?? null;
  if (nextRoleId === (settings.roleId ?? null) && nextUnverifiedId === (settings.unverifiedRoleId ?? null)) return;
  if (!featureStore?.update) return;
  await featureStore.update(state => {
    state.verification = {
      ...(state.verification ?? {}),
      roleId: nextRoleId,
      unverifiedRoleId: nextUnverifiedId,
    };
  });
}

async function refreshStore(featureStore) {
  if (typeof featureStore?.refresh === 'function') await featureStore.refresh().catch(error => {
    verificationLog('warn', 'refresh_failed', { error: error.message });
  });
}

function memberHasRole(member, roleId) {
  if (!member || !roleId) return false;
  const roles = member.roles;
  if (roles?.cache?.has?.(roleId) || roles?.cache?.has?.(String(roleId))) return true;
  if (typeof roles?.has === 'function' && (roles.has(roleId) || roles.has(String(roleId)))) return true;
  return false;
}

export async function handleVerificationButton(interaction, { featureStore, reply, defer, log } = {}) {
  const guild = interaction.guild;
  const userId = interaction.user?.id;
  verificationLog('info', 'button_clicked', {
    guildId: guild?.id ?? interaction.guildId,
    userId,
    customId: interaction.customId,
    channelId: interaction.channelId,
  });
  if (!guild) {
    verificationLog('warn', 'skipped', { reason: 'not_in_guild', userId, customId: interaction.customId });
    return reply(interaction, 'Weryfikacja działa tylko na serwerze Discord.');
  }
  await defer(interaction);
  await refreshStore(featureStore);
  const settings = featureStore.snapshot().verification ?? {};
  const resolved = await resolveVerificationRoles(guild, settings);
  if (!resolved.verified) {
    verificationLog('warn', 'skipped', {
      reason: 'missing_role',
      guildId: guild.id,
      userId,
      configuredRoleId: settings.roleId ?? '',
    });
    return reply(interaction, 'Weryfikacja nie jest jeszcze skonfigurowana. Administracja musi użyć /weryfikacja-panel albo wskazać rolę w panelu WWW. Bot szuka też ról o nazwie Zweryfikowany, Członek, Member albo Gracz.');
  }
  if (resolved.verifiedSource === 'name' || resolved.unverifiedSource === 'name') {
    verificationLog('info', 'role_fallback', {
      guildId: guild.id,
      roleId: resolved.verified.id,
      roleName: resolved.verified.name,
      unverifiedRoleId: resolved.unverified?.id ?? '',
      verifiedSource: resolved.verifiedSource,
      unverifiedSource: resolved.unverifiedSource ?? '',
    });
    await persistResolvedRoles(featureStore, resolved, settings).catch(error => {
      verificationLog('warn', 'persist_failed', { guildId: guild.id, error: error.message });
    });
  }
  const bot = guild.members.me ?? await guild.members.fetchMe();
  const verifiedCheck = botCanAssignRole(bot, resolved.verified);
  if (!verifiedCheck.ok) {
    verificationLog('warn', 'skipped', {
      reason: verifiedCheck.reason,
      guildId: guild.id,
      userId,
      roleId: resolved.verified.id,
      botHighest: bot?.roles?.highest?.position ?? '',
      rolePosition: resolved.verified.position ?? '',
    });
    return reply(interaction, assignFailureMessage(verifiedCheck.reason));
  }
  const member = interaction.member?.roles ? interaction.member : await guild.members.fetch(userId);
  const hadVerified = memberHasRole(member, resolved.verified.id);
  try {
    if (!hadVerified) {
      await member.roles.add(resolved.verified, 'Weryfikacja przez panel StrefaBot');
      verificationLog('info', 'role_assigned', { guildId: guild.id, userId, roleId: resolved.verified.id });
    } else {
      verificationLog('info', 'already_verified', { guildId: guild.id, userId, roleId: resolved.verified.id });
    }
  } catch (error) {
    verificationLog('warn', 'assign_failed', {
      guildId: guild.id,
      userId,
      roleId: resolved.verified.id,
      code: discordErrorCode(error),
      error: error.message,
    });
    return reply(interaction, `Nie udało się nadać roli weryfikacji (kod ${discordErrorCode(error)}). Administracja musi sprawdzić uprawnienia i hierarchię bota.`);
  }

  let removedUnverified = false;
  let unverifiedLeft = false;
  if (resolved.unverified && memberHasRole(member, resolved.unverified.id)) {
    const unverifiedCheck = botCanAssignRole(bot, resolved.unverified);
    if (!unverifiedCheck.ok) {
      unverifiedLeft = true;
      verificationLog('warn', 'unverified_remove_skipped', {
        reason: unverifiedCheck.reason,
        guildId: guild.id,
        userId,
        roleId: resolved.unverified.id,
      });
    } else {
      try {
        await member.roles.remove(resolved.unverified, 'Weryfikacja przez panel StrefaBot');
        removedUnverified = true;
        verificationLog('info', 'unverified_removed', { guildId: guild.id, userId, roleId: resolved.unverified.id });
      } catch (error) {
        unverifiedLeft = true;
        verificationLog('warn', 'unverified_remove_failed', {
          guildId: guild.id,
          userId,
          roleId: resolved.unverified.id,
          code: discordErrorCode(error),
          error: error.message,
        });
      }
    }
  }

  if (typeof log === 'function') {
    await log(
      guild,
      '✅ Użytkownik zweryfikowany',
      `Użytkownik: <@${userId}>\nRola: <@&${resolved.verified.id}>${removedUnverified ? `\nZdjęto rolę: <@&${resolved.unverified.id}>` : ''}`,
    ).catch(error => verificationLog('warn', 'discord_log_failed', { guildId: guild.id, error: error.message }));
  }

  const extra = removedUnverified
    ? ' Zdjęto rolę niezweryfikowanego.'
    : unverifiedLeft
      ? ' Nie udało się zdjąć roli niezweryfikowanego — administracja musi sprawdzić hierarchię bota.'
      : '';
  if (hadVerified && !removedUnverified) {
    verificationLog('info', 'completed_already_had_role', { guildId: guild.id, userId, roleId: resolved.verified.id });
    return reply(interaction, `Masz już rolę <@&${resolved.verified.id}>.${extra}`);
  }
  verificationLog('info', 'completed', { guildId: guild.id, userId, roleId: resolved.verified.id, removedUnverified });
  if (hadVerified) return reply(interaction, `Masz już rolę <@&${resolved.verified.id}>.${extra}`);
  return reply(interaction, `✅ Weryfikacja zakończona. Otrzymujesz rolę <@&${resolved.verified.id}>.${extra}`);
}

export async function assignUnverifiedOnJoin(member, { featureStore } = {}) {
  if (!member?.guild || member.user?.bot) return { skipped: true, reason: 'bot_or_missing_guild' };
  await refreshStore(featureStore);
  const settings = featureStore.snapshot().verification ?? {};
  const resolved = await resolveVerificationRoles(member.guild, settings);
  if (!resolved.unverified) {
    verificationLog('info', 'join_skipped', { reason: 'no_unverified_role', guildId: member.guild.id, userId: member.id });
    return { skipped: true, reason: 'no_unverified_role' };
  }
  if (resolved.verified && memberHasRole(member, resolved.verified.id)) {
    verificationLog('info', 'join_skipped', { reason: 'already_verified', guildId: member.guild.id, userId: member.id });
    return { skipped: true, reason: 'already_verified' };
  }
  if (memberHasRole(member, resolved.unverified.id)) {
    verificationLog('info', 'join_skipped', { reason: 'already_unverified', guildId: member.guild.id, userId: member.id });
    return { skipped: true, reason: 'already_unverified' };
  }
  const bot = member.guild.members.me ?? await member.guild.members.fetchMe();
  const check = botCanAssignRole(bot, resolved.unverified);
  if (!check.ok) {
    verificationLog('warn', 'join_unverified_failed', {
      reason: check.reason,
      guildId: member.guild.id,
      userId: member.id,
      roleId: resolved.unverified.id,
    });
    return { skipped: true, reason: check.reason };
  }
  try {
    await member.roles.add(resolved.unverified, 'Rola niezweryfikowanego po dołączeniu');
    if (resolved.unverifiedSource === 'name' || resolved.verifiedSource === 'name') {
      await persistResolvedRoles(featureStore, resolved, settings).catch(error => {
        verificationLog('warn', 'persist_failed', { guildId: member.guild.id, error: error.message });
      });
    }
    verificationLog('info', 'join_unverified_assigned', {
      guildId: member.guild.id,
      userId: member.id,
      roleId: resolved.unverified.id,
    });
    return { assigned: true, roleId: resolved.unverified.id };
  } catch (error) {
    verificationLog('warn', 'join_unverified_failed', {
      guildId: member.guild.id,
      userId: member.id,
      roleId: resolved.unverified.id,
      code: discordErrorCode(error),
      error: error.message,
    });
    return { skipped: true, reason: 'assign_failed', code: discordErrorCode(error) };
  }
}
