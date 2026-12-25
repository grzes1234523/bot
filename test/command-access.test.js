import test from 'node:test';
import assert from 'node:assert/strict';
import {Collection} from 'discord.js';
import {commands,recruitmentCommands,guildRegistrationCommands} from '../src/commands.js';
import {featureCommands,createFeatureHandlers} from '../src/features.js';
import {proCommands,createProSystem,isProCommand} from '../src/pro-system.js';
import {createRecruitmentHandlers} from '../src/recruitment.js';
import {welcomeCommands,createWelcomeSystem} from '../src/welcome.js';
import {levelCommands,createLevelSystem} from '../src/levels.js';
import {changelogCommands,handleChangelogCommand} from '../src/changelog.js';
import {clearMessagesCommand} from '../src/clear-messages.js';
const publicNames=new Set(['zapros','statystyki','ekonomia-portfel','ekonomia-daily','ekonomia-praca','ekonomia-przelej','ekonomia-ranking','ekonomia-bank','level','poziom','ranking','zabawa','pomysl','rekrutacja-status','rekrutacja-moje','rekrutacja-pomoc','tlumacz','tlumacz-glosowy']);
const ownerOnlyNames=new Set(['rozbuduj-serwer','przebuduj-serwer','serwer-przebuduj']);
const guildOnlyAdmin=new Set([...recruitmentCommands,...featureCommands,...welcomeCommands,...changelogCommands,clearMessagesCommand].filter(c=>!publicNames.has(c.name)).map(c=>c.name));
test('wszystkie komendy slash są widoczne w pickerze Discorda bez default_member_permissions',()=>{
 for(const command of guildRegistrationCommands){
  const d=command.toJSON();
  const payload=JSON.parse(JSON.stringify(d));
  assert.equal(payload.default_member_permissions??null,null,d.name);
 }
 const names=commands.map(c=>c.name);assert.equal(new Set(names).size,names.length);
});
test('komendy administracyjne zostają tylko na serwerze, a publiczne nie dostają bramki Discorda',()=>{
 for(const command of [...recruitmentCommands,...featureCommands].filter(c=>!publicNames.has(c.name))){const d=command.toJSON();assert.equal(d.default_member_permissions??null,null,d.name);assert.equal(d.dm_permission,false,d.name);}
 for(const name of ownerOnlyNames){const d=commands.find(c=>c.name===name).toJSON();assert.equal(d.default_member_permissions??null,null,name);assert.equal(d.dm_permission,false,name);}
 for(const command of [...welcomeCommands,...levelCommands.filter(c=>c.name==='poziomy-ustaw'),...changelogCommands]){assert.equal(command.toJSON().default_member_permissions??null,null,command.name);}
 assert.ok(guildOnlyAdmin.has('wyczysc')&&guildOnlyAdmin.has('mute')&&guildOnlyAdmin.has('rekrutacja-panel'));
});
test('układ całego serwera nie ma bramki Discorda i działa tylko na serwerze',()=>{
 for(const name of ownerOnlyNames){const d=commands.find(c=>c.name===name).toJSON();const payload=JSON.parse(JSON.stringify(d));assert.equal(payload.default_member_permissions??null,null,name);assert.equal(payload.dm_permission,false,name);}
});
test('ticket gracza nie zawiera konfiguracji ani operacji obsługi',()=>{
 const defs=proCommands.map(c=>c.toJSON());const personal=defs.find(c=>c.name==='ticket'),admin=defs.find(c=>c.name==='ticket-admin');
 assert.deepEqual(personal.options.map(o=>o.name).sort(),['historia','ocena','transcript','zamknij']);assert.equal(personal.default_member_permissions,null);
 assert.equal(admin.default_member_permissions,null);assert.equal(defs.find(c=>c.name==='embed').default_member_permissions??null,null);
 for(const name of ['panel','konfiguracja','administrator','przejmij','eksport'])assert.ok(admin.options.some(o=>o.name===name));assert.equal(isProCommand('ticket-admin'),true);
});
test('zwykły gracz nie uruchomi konfiguracji nawet po ominięciu widoczności Discorda',async()=>{
 const state={autoChannels:{createdIds:[]},tickets:{items:[],guildSettings:{}}};let writes=0;const store={snapshot:()=>structuredClone(state),update:async()=>{writes++;throw new Error('Zapis niedozwolony');}};
 const features=createFeatureHandlers({client:{},cfg:{guildId:'guild'},featureStore:store});
 const replies=[];const interaction={guildId:'guild',guild:{id:'guild',ownerId:'owner'},user:{id:'player'},memberPermissions:{has:()=>false},member:{roles:{cache:new Collection()}},reply:async p=>replies.push(p),inGuild:()=>true,options:{getSubcommand:()=> 'panel'}};
 for(const commandName of ['auto-mod-fraza','auto-mod-lista','auto-kanaly-ustaw','logi-ustaw','weryfikacja-panel','moderacja-ban','mute','unmute','ban','unban'])await features.command({...interaction,commandName});
 const recruitment=createRecruitmentHandlers({client:{},cfg:{guildId:'guild'},featureStore:store,store:{},reportFailure:()=>{}});await recruitment.command({...interaction,commandName:'rekrutacja-akceptuj'});
 await createProSystem({client:{},featureStore:store,cfg:{}}).command({...interaction,commandName:'ticket-admin'});
 assert.equal(writes,0);assert.equal(replies.length,12);for(const p of replies)assert.match(p.content,/uprawnie|administrac/i);
});
test('właściciel serwera uruchamia komendy administracyjne nawet bez memberPermissions',async()=>{
 const replies=[];
 const owner={guildId:'guild',guild:{id:'guild',ownerId:'owner'},user:{id:'owner'},memberPermissions:{has:()=>false},member:{roles:{cache:new Collection()}},reply:async p=>replies.push(p),deferReply:async()=>{},editReply:async p=>replies.push(p),inGuild:()=>true,options:{getBoolean:()=>true,getSubcommand:()=>'lista',getChannel:()=>null}};
 const welcomeStore={snapshot:()=>({welcome:{guilds:{}}}),update:async change=>change({welcome:{guilds:{}}})};
 await createWelcomeSystem({featureStore:welcomeStore,guildId:'guild'}).command({...owner,commandName:'powitanie-wylacz'});
 assert.match(replies.at(-1),/wyłączone|Powitania/i);
 const levelState={levels:{guilds:{}}};
 await createLevelSystem({client:{guilds:{cache:new Map()}},featureStore:{snapshot:()=>structuredClone(levelState),update:async change=>change(levelState)},guildId:'guild'}).command({...owner,commandName:'poziomy-ustaw',reply:async p=>replies.push(p.content??p)});
 assert.equal(levelState.levels.guilds.guild.settings.enabled,true);
 const changelogState={};
 await handleChangelogCommand({...owner,commandName:'aktualizacja',options:{getString:name=>({typ:'dodano',obszar:'bot',opis:'Nowa funkcja'}[name])},reply:async p=>replies.push(p)},{update:async change=>change(changelogState)});
 assert.equal(changelogState.changelog.guild[0].description,'Nowa funkcja');
 const recruitment=createRecruitmentHandlers({client:{},cfg:{guildId:'guild'},featureStore:{snapshot:()=>({}),update:async()=>{}},store:{list:()=>[]},reportFailure:()=>{}});
 await recruitment.command({...owner,commandName:'rekrutacja-lista',options:{getString:()=>null}});
 assert.match(String(replies.at(-1).content??replies.at(-1)),/Brak podań|podań/i);
});
