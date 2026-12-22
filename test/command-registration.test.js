import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ApplicationCommandManager, SlashCommandBuilder } from 'discord.js';
import { commandPayload, deployRegisteredCommands, registerGlobalCommands, registerGuildCommands } from '../src/command-registration.js';
import { guildRegistrationCommands } from '../src/commands.js';

const commands = ['pierwsza', 'auto-mod-fraza', 'ostatnia'].map(name => new SlashCommandBuilder().setName(name).setDescription('Opis').setDMPermission(false));

function fixture() {
  const setCalls = [];
  const errors = [];
  const logs = [];
  const guild = {
    id: '123',
    name: 'Testowy',
    available: true,
    commands: { set: async data => { setCalls.push(data); return { size: data.length }; } },
  };
  return {
    guild,
    setCalls,
    errors,
    logs,
    args: {
      guild,
      commands,
      reportFailure: (context, error) => errors.push({ context, error }),
      log: message => logs.push(message),
    },
  };
}

test('rejestruje komendy zbiorczo jednym wywołaniem set i loguje podsumowanie', async () => {
  const f = fixture();
  const result = await registerGuildCommands(f.args);
  assert.equal(result.ok, true);
  assert.equal(result.updated, 3);
  assert.equal(result.failed, 0);
  assert.equal(f.setCalls.length, 1);
  assert.deepEqual(f.setCalls[0].map(command => command.name), ['pierwsza', 'auto-mod-fraza', 'ostatnia']);
  assert.equal(f.setCalls[0][0].description, 'Opis');
  assert.equal(f.setCalls[0][0].dm_permission, false);
  assert.equal(f.setCalls[0][0].default_member_permissions, null);
  assert.equal(typeof f.setCalls[0][0].toJSON, 'undefined');
  assert.deepEqual(f.logs, ['✅ Zarejestrowano 3 komend na serwerze Testowy (123)']);
  assert.equal(f.errors.length, 0);
});

test('domyślny log to console.log', async () => {
  const f = fixture();
  delete f.args.log;
  const lines = [];
  const original = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  try {
    await registerGuildCommands(f.args);
  } finally {
    console.log = original;
  }
  assert.ok(lines.includes('✅ Zarejestrowano 3 komend na serwerze Testowy (123)'));
});

test('50001 i 10004 przy set zgłaszają brak dostępu bot + applications.commands', async () => {
  for (const code of [50001, 10004]) {
    const f = fixture();
    f.guild.commands.set = async () => { throw { code, message: 'Missing Access', rawError: { code, message: 'Missing Access' } }; };
    const result = await registerGuildCommands(f.args);
    assert.equal(result.reason, 'missing_access');
    assert.equal(result.ok, false);
    assert.equal(f.setCalls.length, 0);
    assert.equal(f.logs.length, 0);
    assert.equal(f.errors.length, 1);
    assert.match(f.errors[0].context, /Testowy \(123\)/);
    assert.match(f.errors[0].context, /bot \+ applications\.commands/);
    assert.equal(f.errors[0].error.code, code);
  }
});

test('inny błąd API podaje kod, komunikat i rawError', async () => {
  const f = fixture();
  const rawError = {
    message: 'Invalid Form Body',
    code: 50035,
    errors: { 0: { name: { _errors: [{ code: 'APPLICATION_COMMANDS_DUPLICATE_NAME', message: 'Nazwa zajęta' }] } } },
  };
  f.guild.commands.set = async data => {
    f.setCalls.push(data);
    const error = new Error('Invalid Form Body\n0.name[APPLICATION_COMMANDS_DUPLICATE_NAME]: Nazwa zajęta');
    error.code = 50035;
    error.status = 400;
    error.rawError = rawError;
    throw error;
  };
  const result = await registerGuildCommands(f.args);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'set_failed');
  assert.equal(result.failed, 1);
  assert.equal(result.updated, 0);
  assert.equal(f.setCalls.length, 1);
  assert.equal(f.logs.length, 0);
  assert.equal(f.errors.length, 1);
  assert.match(f.errors[0].context, /Testowy \(123\)/);
  assert.match(f.errors[0].context, /code=50035/);
  assert.match(f.errors[0].context, /status=400/);
  assert.match(f.errors[0].context, /Invalid Form Body/);
  assert.match(f.errors[0].context, /rawError=/);
  assert.match(f.errors[0].context, /APPLICATION_COMMANDS_DUPLICATE_NAME/);
  assert.match(f.errors[0].context, /komendy: pierwsza, auto-mod-fraza, ostatnia/);
  assert.equal(f.errors[0].error.rawError, rawError);
});

test('niedostępny albo nieaktywny serwer nie wywołuje set', async () => {
  const inactive = fixture();
  inactive.args.isActive = () => false;
  assert.equal((await registerGuildCommands(inactive.args)).reason, 'unavailable');
  assert.equal(inactive.setCalls.length, 0);

  const unavailable = fixture();
  unavailable.guild.available = false;
  assert.equal((await registerGuildCommands(unavailable.args)).reason, 'unavailable');
  assert.equal(unavailable.setCalls.length, 0);
  assert.equal(unavailable.logs.length, 0);
});

test('utrata serwera w trakcie set nie loguje sukcesu i nie ponawia żądania', async () => {
  const f = fixture();
  let active = true;
  f.args.isActive = () => active;
  f.guild.commands.set = async data => { f.setCalls.push(data); active = false; return { size: data.length }; };
  const result = await registerGuildCommands(f.args);
  assert.equal(result.reason, 'unavailable');
  assert.equal(result.updated, 3);
  assert.equal(f.setCalls.length, 1);
  assert.equal(f.logs.length, 0);
  assert.equal(f.errors.length, 0);
});

test('start bota czyści komendy globalne z zachowaniem wejścia i nie przerywa pozostałych serwerów', () => {
  const source = fs.readFileSync(new URL('../src/bot.js', import.meta.url), 'utf8');
  assert.match(source, /clearObsoleteGlobalCommands\(\{ applicationCommands: ready\.application\.commands/);
  assert.doesNotMatch(source, /commands: proCommands/);
  assert.match(source, /guildRegistrationCommands/);
  assert.match(source, /slash commandName=\$\{interaction\.commandName\} guildId=\$\{interaction\.guildId/);
  assert.match(source, /Konfiguracja serwera \$\{joined\?\.name/);
  const panel = fs.readFileSync(new URL('../src/panel.js', import.meta.url), 'utf8');
  assert.match(panel, /sanitizeDiagnostic\(error\)/);
  const deploy = fs.readFileSync(new URL('../src/deploy-commands.js', import.meta.url), 'utf8');
  assert.match(deploy, /guildRegistrationCommands/);
  assert.match(deploy, /deployRegisteredCommands/);
  assert.doesNotMatch(deploy, /proCommands/);
});

test('payload slash zawsze wysyła default_member_permissions: null, także po JSON.stringify', () => {
  const stripped = JSON.parse(JSON.stringify({ name: 'ticket', description: 'Opis' }));
  assert.equal(Object.hasOwn(stripped, 'default_member_permissions'), false);
  const payload = commandPayload({ name: 'ticket', description: 'Opis' });
  assert.equal(payload.default_member_permissions, null);
  assert.equal(JSON.parse(JSON.stringify(payload)).default_member_permissions, null);
  for (const command of guildRegistrationCommands) {
    const registered = commandPayload(command);
    assert.equal(registered.default_member_permissions, null, registered.name);
  }
  const entry = commandPayload({ name: 'launch', type: 4, description: 'Start' });
  assert.equal(Object.hasOwn(entry, 'default_member_permissions'), false);
});

test('rejestracja serwerowa nie odczytuje komend globalnych', async () => {
  const f = fixture();
  f.guild.commands.fetch = async () => { throw new Error('nie powinno być odczytu'); };
  const result = await registerGuildCommands(f.args);
  assert.equal(result.ok, true);
  assert.equal(f.setCalls.length, 1);
  assert.equal(f.setCalls[0].some(command => command.type === 4), false);
});

test('czyszczenie globalne zostawia tylko komendę wejścia typu 4', async () => {
  const setCalls = [];
  const manager = {
    fetch: async () => new Map([['entry', { name: 'launch', type: 4, description: 'Start aktywności', handler: 2 }]]),
    set: async data => { setCalls.push(data); return { size: data.length }; },
  };
  const result = await registerGlobalCommands({
    applicationCommands: manager,
    commands: [],
    reportFailure: () => { throw new Error('nie powinno być błędu'); },
    log: () => {},
  });
  assert.equal(result.ok, true);
  assert.equal(setCalls[0].length, 1);
  assert.equal(setCalls[0][0].type, 4);
  assert.equal(setCalls[0][0].name, 'launch');
  assert.equal(setCalls[0].some(command => ['ticket', 'ticket-admin', 'embed'].includes(command.name)), false);
});

test('ręczny deploy używa tych samych payloadów i czyści komendy globalne', async () => {
  const puts = [];
  const rest = {
    put: async (route, { body }) => { puts.push({ route, body }); return body; },
    get: async () => ([
      { name: 'ticket', type: 1, description: 'stara globalna' },
      { name: 'launch', type: 4, description: 'Start', handler: 1 },
    ]),
  };
  const result = await deployRegisteredCommands({
    rest,
    clientId: 'app',
    guildId: 'guild',
    commands: guildRegistrationCommands,
    log: () => {},
  });
  assert.equal(result.guild, guildRegistrationCommands.length);
  assert.equal(puts[0].body.length, guildRegistrationCommands.length);
  assert.ok(puts[0].body.every(command => command.default_member_permissions === null));
  assert.deepEqual(puts[0].body.map(command => command.name).filter(name => ['ticket', 'ticket-admin', 'embed'].includes(name)).sort(), ['embed', 'ticket', 'ticket-admin']);
  assert.equal(puts[1].body.length, 1);
  assert.equal(puts[1].body[0].type, 4);
  assert.equal(puts[1].body[0].name, 'launch');
});

test('globalna rejestracja zachowuje istniejącą komendę wejścia typu 4', async () => {
  const setCalls = [];
  const fetches = [];
  const entry = {
    id: 'entry-command',
    name: 'launch',
    type: 4,
    description: 'Start aktywności',
    handler: 2,
    nameLocalizations: { pl: 'start' },
    descriptionLocalizations: { pl: 'Uruchom' },
  };
  const manager = {
    fetch: async options => { fetches.push(options); return new Map([[entry.id, entry]]); },
    set: async data => { setCalls.push(data); return { size: data.length }; },
  };
  const result = await registerGlobalCommands({
    applicationCommands: manager,
    commands,
    reportFailure: () => { throw new Error('nie powinno być błędu'); },
    log: () => {},
  });
  assert.equal(result.ok, true);
  assert.equal(result.updated, 4);
  assert.deepEqual(fetches, [{ withLocalizations: true }]);
  const preserved = setCalls[0].find(command => command.type === 4);
  assert.equal(preserved.name, 'launch');
  assert.equal(preserved.description, 'Start aktywności');
  assert.equal(preserved.handler, 2);
  assert.deepEqual(preserved.name_localizations, { pl: 'start' });
  assert.deepEqual(preserved.description_localizations, { pl: 'Uruchom' });
  assert.equal(setCalls[0].filter(command => command.name === 'launch').length, 1);
  assert.deepEqual(setCalls[0].filter(command => command.type !== 4).map(command => command.name), ['pierwsza', 'auto-mod-fraza', 'ostatnia']);
  const sent = ApplicationCommandManager.transformCommand(preserved);
  assert.equal(sent.type, 4);
  assert.equal(sent.handler, 2);
  assert.equal(sent.name, 'launch');
  assert.equal(sent.description, 'Start aktywności');
});

test('własna komenda typu 4 nie jest dublowana komendą z aplikacji', async () => {
  const setCalls = [];
  const own = { name: 'launch', type: 4, description: 'własny', handler: 1 };
  const manager = {
    fetch: async () => new Map([['entry', { name: 'launch', type: 4, description: 'z Discorda', handler: 2 }]]),
    set: async data => { setCalls.push(data); return { size: data.length }; },
  };
  const result = await registerGlobalCommands({ applicationCommands: manager, commands: [...commands, own], log: () => {}, reportFailure: () => {} });
  assert.equal(result.ok, true);
  const entries = setCalls[0].filter(command => command.name === 'launch');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].description, 'własny');
  assert.equal(entries[0].handler, 1);
});

test('błąd 50240 ponawia zapis razem z komendą wejścia', async () => {
  const setCalls = [];
  let fetches = 0;
  const entry = { name: 'launch', type: 4, description: '', handler: 1 };
  const manager = {
    fetch: async () => {
      fetches += 1;
      return fetches === 1 ? new Map() : new Map([['entry', entry]]);
    },
    set: async data => {
      setCalls.push(data);
      if (!data.some(command => command.type === 4)) {
        const error = new Error("You cannot remove this app's Entry Point command in a bulk update operation.");
        error.code = 50240;
        error.rawError = { code: 50240, message: error.message };
        throw error;
      }
      return { size: data.length };
    },
  };
  const errors = [];
  const result = await registerGlobalCommands({
    applicationCommands: manager,
    commands,
    log: () => {},
    reportFailure: (context, error) => errors.push({ context, error }),
  });
  assert.equal(result.ok, true);
  assert.equal(fetches, 2);
  assert.equal(setCalls.length, 2);
  assert.equal(setCalls[1].some(command => command.type === 4 && command.name === 'launch'), true);
  assert.equal(errors.length, 0);
});

test('brak commands.set zgłasza jeden czytelny błąd zamiast wyjątku', async () => {
  const f = fixture();
  f.guild.commands = { fetch: async () => { throw new Error('nie powinno być odczytu'); }, create: async () => { throw new Error('nie powinno być tworzenia'); } };
  const result = await registerGuildCommands(f.args);
  assert.equal(result.reason, 'set_unavailable');
  assert.equal(f.errors.length, 1);
  assert.match(f.errors[0].context, /commands\.set jest niedostępna dla Testowy \(123\)/);
  assert.equal(f.logs.length, 0);
});
