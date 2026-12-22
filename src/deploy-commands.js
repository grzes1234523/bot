import { REST } from 'discord.js';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { readConfig } from './config.js';
import { guildRegistrationCommands } from './commands.js';
import { deployRegisteredCommands } from './command-registration.js';

export async function deployCommands(config = readConfig(), rest = new REST({ version: '10' }).setToken(config.token)) {
  await deployRegisteredCommands({
    rest,
    clientId: config.clientId,
    guildId: config.guildId,
    commands: guildRegistrationCommands,
  });
  console.log('Komendy slash zarejestrowane na serwerze; przestarzałe komendy globalne zostały wyczyszczone.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  deployCommands().catch(error => {
    console.error('Błąd rejestracji komend:', error);
    process.exitCode = 1;
  });
}
