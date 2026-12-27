import test from 'node:test';
import assert from 'node:assert/strict';
import { ApplicationCommandOptionType as OptionType, ChannelType } from 'discord.js';
import { guildRegistrationCommands, recruitmentCommands } from '../src/commands.js';
import { serverBuilderCommands } from '../src/server-builder.js';
import { featureCommands } from '../src/features.js';
import { levelCommands } from '../src/levels.js';
import { welcomeCommands, farewellCommands } from '../src/welcome.js';
import { communityCommands } from '../src/community.js';
import { changelogCommands } from '../src/changelog.js';
import { proCommands } from '../src/pro-system.js';
import { translatorCommands } from '../src/translator.js';
import { rolePermissionCommands } from '../src/role-permissions.js';
import { antiAltCommands } from '../src/anti-alt.js';

const GUILD_COMMAND_LIMIT = 100;
const NAME_PATTERN = /^[-_\p{L}\p{N}\p{sc=Deva}\p{sc=Thai}]{1,32}$/u;
const CHOICE_TYPES = new Set([OptionType.String, OptionType.Integer, OptionType.Number]);
const CHANNEL_TYPES = new Set(Object.values(ChannelType).filter(value => typeof value === 'number'));

function assertName(name, path) {
  assert.equal(typeof name, 'string', path);
  assert.match(name, NAME_PATTERN, path);
  assert.equal(name, name.toLowerCase(), `${path} musi być zapisana małymi literami`);
}

function assertDescription(description, path) {
  assert.equal(typeof description, 'string', path);
  assert.ok(description.length >= 1 && description.length <= 100, `${path} ma ${description?.length ?? 0} znaków, a Discord wymaga 1–100`);
}

function assertChoices(option, path) {
  if (!option.choices) return;
  assert.ok(CHOICE_TYPES.has(option.type), `${path} nie może mieć choices`);
  assert.equal(Boolean(option.autocomplete), false, `${path} nie może łączyć choices z autocomplete`);
  assert.ok(option.choices.length >= 1 && option.choices.length <= 25, `${path} ma ${option.choices.length} wyborów`);
  const values = option.choices.map(choice => `${typeof choice.value}:${choice.value}`);
  assert.equal(new Set(values).size, values.length, `${path} powtarza wartość wyboru`);
  for (const choice of option.choices) {
    assert.equal(typeof choice.name, 'string', path);
    assert.ok(choice.name.length >= 1 && choice.name.length <= 100, `${path} wybór ${JSON.stringify(choice.name)}`);
    if (option.type === OptionType.String) {
      assert.equal(typeof choice.value, 'string', path);
      assert.ok(choice.value.length >= 1 && choice.value.length <= 100, `${path} wartość ${JSON.stringify(choice.value)}`);
    } else {
      assert.equal(typeof choice.value, 'number', path);
      assert.ok(Number.isFinite(choice.value), path);
    }
  }
}

function assertOption(option, path, { allowSubcommands }) {
  assertName(option.name, path);
  assertDescription(option.description, path);
  assert.ok(option.type >= OptionType.Subcommand && option.type <= OptionType.Attachment, `${path} ma nieznany typ ${option.type}`);
  if (option.type === OptionType.SubcommandGroup) {
    assert.equal(allowSubcommands, true, `${path} jest zagnieżdżoną grupą`);
    assert.ok(option.options?.length, `${path} nie ma podkomend`);
    for (const child of option.options) assert.equal(child.type, OptionType.Subcommand, `${path}.${child.name} musi być podkomendą`);
    assertOptions(option.options, path, false);
    return;
  }
  if (option.type === OptionType.Subcommand) {
    assert.equal(allowSubcommands, true, `${path} jest zagnieżdżoną podkomendą`);
    assertOptions(option.options, path, false);
    return;
  }
  assertChoices(option, path);
  if (option.min_length != null) assert.ok(option.min_length >= 0 && option.min_length <= 6000, path);
  if (option.max_length != null) assert.ok(option.max_length >= 1 && option.max_length <= 6000, path);
  if (option.min_length != null && option.max_length != null) assert.ok(option.min_length <= option.max_length, path);
  if (option.min_value != null) assert.ok(option.min_value >= Number.MIN_SAFE_INTEGER && option.min_value <= Number.MAX_SAFE_INTEGER, path);
  if (option.max_value != null) assert.ok(option.max_value >= Number.MIN_SAFE_INTEGER && option.max_value <= Number.MAX_SAFE_INTEGER, path);
  if (option.min_value != null && option.max_value != null) assert.ok(option.min_value <= option.max_value, path);
  if (option.channel_types) {
    assert.ok(option.channel_types.length >= 1, path);
    for (const channelType of option.channel_types) assert.ok(CHANNEL_TYPES.has(channelType), `${path} typ kanału ${channelType}`);
  }
}

function assertOptions(options, path, allowSubcommands) {
  if (!options) return;
  assert.ok(Array.isArray(options), path);
  assert.ok(options.length <= 25, `${path} ma ${options.length} opcji`);
  const names = options.map(option => option.name);
  assert.equal(new Set(names).size, names.length, `${path} powtarza nazwę opcji`);
  const hasSubcommand = options.some(option => option.type === OptionType.Subcommand || option.type === OptionType.SubcommandGroup);
  const hasValue = options.some(option => option.type !== OptionType.Subcommand && option.type !== OptionType.SubcommandGroup);
  assert.equal(hasSubcommand && hasValue, false, `${path} miesza podkomendy ze zwykłymi opcjami`);
  let sawOptional = false;
  for (const option of options) {
    if (option.type !== OptionType.Subcommand && option.type !== OptionType.SubcommandGroup) {
      if (option.required) assert.equal(sawOptional, false, `${path}.${option.name} jest wymagana po opcjonalnej`);
      else sawOptional = true;
    }
    assertOption(option, `${path}.${option.name}`, { allowSubcommands });
  }
}

test('komendy gildii mają unikalne, poprawne nazwy i mieszczą się w limicie Discorda', () => {
  const expected = [
    ...serverBuilderCommands,
    ...recruitmentCommands,
    ...featureCommands,
    ...levelCommands,
    ...welcomeCommands,
    ...farewellCommands,
    ...communityCommands,
    ...translatorCommands,
    ...rolePermissionCommands,
    ...antiAltCommands,
    ...changelogCommands,
    ...proCommands,
  ];
  assert.deepEqual(guildRegistrationCommands.map(command => command.name), expected.map(command => command.name));
  const payloads = guildRegistrationCommands.map(command => command.toJSON());
  assert.ok(payloads.length > 0);
  assert.ok(payloads.length <= GUILD_COMMAND_LIMIT, `Discord przyjmuje ${GUILD_COMMAND_LIMIT} komend gildii, jest ${payloads.length}`);
  const names = payloads.map(command => command.name);
  const duplicates = names.filter((name, index) => names.indexOf(name) !== index);
  assert.deepEqual(duplicates, []);
  for (const payload of payloads) {
    assertName(payload.name, payload.name);
    assertDescription(payload.description, payload.name);
    assert.ok(payload.type == null || payload.type === 1, payload.name);
    if (payload.dm_permission != null) assert.equal(typeof payload.dm_permission, 'boolean', payload.name);
    assert.equal(payload.default_member_permissions ?? null, null, payload.name);
    assertOptions(payload.options, payload.name, true);
  }
  for (const name of ['rozbuduj-serwer', 'rekrutacja-panel', 'wyczysc', 'mute', 'ban', 'level', 'powitanie-ustaw', 'pozegnanie-ustaw', 'zabawa', 'aktualizacja', 'ticket', 'ticket-admin', 'embed', 'tlumacz', 'tlumacz-kanal', 'tlumacz-glosowy', 'uprawnienia-rol', 'anty-multikonto']) {
    assert.ok(names.includes(name), name);
  }
});
