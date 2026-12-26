import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Collection,ChannelType,OverwriteType,PermissionFlagsBits as P,PermissionOverwrites} from 'discord.js';
import {createServerBuilderSystem,serverBuilderCommands,presetRolePermissions} from '../src/server-builder.js';
import {serverLayout} from '../src/server-layout.js';
import {presetChoices,serverPresets} from '../src/server-presets.js';
function fixture(){
 const channels=new Collection(),roles=new Collection(),created=[],assigned=[],deleted=[],replies=[];let seq=0;
 const channel=options=>({id:`c${++seq}`,guildId:'guild',name:options.name,type:options.type,parentId:options.parent??null,permissionsFor:()=>({has:()=>true}),permissionOverwrites:{cache:new Collection()},delete:async()=>{deleted.push(1);throw new Error('Nie wolno usuwać');}});
 const guild={id:'guild',ownerId:'owner',fetch:async()=>guild,members:{fetchMe:async()=>({permissions:{has:()=>true}})},channels:{fetch:async()=>channels,create:async options=>{created.push(options);const c=channel(options);channels.set(c.id,c);return c;}},roles:{fetch:async()=>roles,create:async options=>{const role={...options,id:`r${++seq}`,managed:false};roles.set(role.id,role);return role;}}};
 const options={nazwa:'Nowy',typ:null,kategoria:null,kolor:null};
 const i={guildId:'guild',guild,user:{id:'owner'},member:{},memberPermissions:{has:()=>true},commandName:'rozbuduj-serwer',options:{getString:name=>options[name]??null,getChannel:name=>options[name]??null},deferReply:async()=>{},reply:async p=>replies.push(p),editReply:async p=>replies.push(p)};
 return{channels,roles,created,assigned,deleted,replies,guild,i,options,system:createServerBuilderSystem({client:{user:{id:'bot'}}})};
}
test('rozbudowa tworzy brakujący układ i role, a drugie wywołanie nie duplikuje elementów',async()=>{
 const f=fixture();await f.system.command(f.i);assert.equal(f.channels.size,51);assert.equal(f.roles.size,9);assert.equal(f.deleted.length,0);
 const logs=f.created.find(channel=>channel.name==='📜 LOGI');
 assert.equal(logs.permissionOverwrites[0].type,OverwriteType.Role);
 const verify=f.created.find(channel=>channel.name==='✅・weryfikacja');
 const verifyEveryone=verify.permissionOverwrites.find(overwrite=>overwrite.id==='guild');
 assert.ok(verifyEveryone.allow.includes(P.ViewChannel));
 assert.ok(verifyEveryone.deny.includes(P.SendMessages));
 const general=f.created.find(channel=>channel.name==='💬・ogólny');
 assert.equal(general.permissionOverwrites,undefined);
 const tickets=f.created.find(channel=>channel.name==='🎫・zgłoszenia');
 assert.equal(Boolean(tickets.permissionOverwrites.find(overwrite=>overwrite.id==='guild').allow?.includes?.(P.ViewChannel)),false);
 assert.equal(logs.permissionOverwrites[1].type,OverwriteType.Member);
 const blind={roles:{resolve:()=>null},client:{users:{resolve:()=>null}}};
 for(const overwrite of logs.permissionOverwrites)assert.equal(PermissionOverwrites.resolve(overwrite,blind).id,overwrite.id);
 const byName=name=>[...f.roles.values()].find(role=>role.name===name);
 assert.deepEqual(byName('👑 Właściciel').permissions,[P.Administrator]);
 assert.deepEqual(byName('🛡️ Administrator').permissions,[P.Administrator]);
 assert.ok(byName('🛡️ Moderator').permissions.includes(P.ModerateMembers));
 assert.ok(byName('🛟 Pomocnik').permissions.includes(P.ManageMessages));
 assert.deepEqual(byName('🎮 Gracz').permissions,[]);
 assert.deepEqual(byName('⭐ VIP').permissions,[]);
 assert.deepEqual(byName('👤 Gość').permissions,[]);
 await f.system.command(f.i);assert.equal(f.channels.size,51);assert.equal(f.roles.size,9);assert.match(f.replies.at(-1).content,/0 kategorii, 0 kanałów, 0 ról/);
});
test('stare komendy również tylko dodają, nie usuwają kanałów',async()=>{
 for(const name of ['przebuduj-serwer','serwer-przebuduj']){const f=fixture();f.i.commandName=name;await f.system.command(f.i);assert.equal(f.channels.size,51);assert.equal(f.deleted.length,0);}
 const source=fs.readFileSync(new URL('../src/bot.js',import.meta.url),'utf8');assert.ok(!source.includes("from './server-rebuild.js'"));assert.match(source,/Usuwanie kanałów tym panelem jest wyłączone/);
});
test('pojedyncza kategoria, kanał i rola powstają bez przebudowy całego serwera',async()=>{
 const f=fixture();f.i.commandName='kategoria-dodaj';await f.system.command(f.i);assert.equal(f.channels.size,1);
 f.options.kategoria=[...f.channels.values()][0];f.options.nazwa='Rozmowy';f.options.typ='voice';f.i.commandName='kanal-dodaj';await f.system.command(f.i);
 assert.equal(f.channels.size,2);assert.equal([...f.channels.values()][1].type,ChannelType.GuildVoice);
 f.i.commandName='rola-dodaj';f.options.nazwa='Przyjaciel';f.options.kolor='#ff0000';await f.system.command(f.i);assert.equal(f.roles.size,1);assert.equal([...f.roles.values()][0].color,0xff0000);assert.deepEqual([...f.roles.values()][0].permissions,[]);
});
test('role zwykłe zostają bez uprawnień, a brak Administratora u bota nie przerywa tworzenia ról',async()=>{
 assert.deepEqual(presetRolePermissions('👑 Właściciel'),[P.Administrator]);
 assert.deepEqual(presetRolePermissions('Minecraft'),[]);
 const f=fixture();
 f.guild.members.fetchMe=async()=>({permissions:{has:needed=>{
  const list=Array.isArray(needed)?needed:[needed];
  return list.every(permission=>permission!==P.Administrator);
 }}});
 await f.system.command(f.i);
 assert.equal(f.roles.size,9);
 assert.deepEqual([...f.roles.values()].find(role=>role.name==='👑 Właściciel').permissions,[]);
 assert.ok([...f.roles.values()].every(role=>!(role.permissions??[]).includes(P.Administrator)));
 assert.match(f.replies.at(-1).content,/Dodano/);

 const retry=fixture();
 retry.guild.roles.create=async options=>{
  if((options.permissions??[]).includes(P.Administrator)||(options.permissions??[]).includes(P.BanMembers))throw new Error('Missing Permissions');
  const role={...options,id:`x${retry.roles.size+1}`,managed:false};retry.roles.set(role.id,role);return role;
 };
 await retry.system.command(retry.i);
 assert.equal(retry.roles.size,9);
 assert.deepEqual([...retry.roles.values()].find(role=>role.name==='🛡️ Administrator').permissions,[]);
 assert.deepEqual([...retry.roles.values()].find(role=>role.name==='🛡️ Moderator').permissions,[]);
 assert.match(retry.replies.at(-1).content,/Dodano/);
});
test('brak uprawnień lub błędny kolor nie tworzy elementów',async()=>{
 const f=fixture();f.i.commandName='rola-dodaj';f.i.user.id='member';f.i.memberPermissions.has=()=>false;await f.system.command(f.i);assert.equal(f.roles.size,0);
 f.i.user.id='owner';f.i.memberPermissions.has=()=>false;f.options.kolor='#00ff00';await f.system.command(f.i);assert.equal(f.roles.size,1);
 f.i.memberPermissions.has=()=>true;f.options.kolor='nie-kolor';await f.system.command(f.i);assert.equal(f.roles.size,1);
 f.i.commandName='rozbuduj-serwer';f.i.user.id='other';await f.system.command(f.i);assert.equal(f.channels.size,0);
});
test('układ serwera nie ustawia default_member_permissions, a osoba inna niż właściciel jest odrzucana',async()=>{
 for(const name of ['rozbuduj-serwer','przebuduj-serwer','serwer-przebuduj']){
  const payload=JSON.parse(JSON.stringify(serverBuilderCommands.find(command=>command.name===name).toJSON()));
  assert.equal(payload.default_member_permissions??null,null,name);
  assert.equal(payload.dm_permission,false,name);
  const f=fixture();f.i.commandName=name;f.i.user.id='other';await f.system.command(f.i);
  assert.equal(f.channels.size,0,name);assert.equal(f.roles.size,0,name);assert.match(f.replies.at(-1).content,/właściciel/);
 }
});
test('nazwy komend są unikalne i obejmują dodawanie kanału, kategorii i roli',()=>{
 const names=serverBuilderCommands.map(c=>c.toJSON().name);assert.equal(new Set(names).size,names.length);for(const name of ['kanal-dodaj','kategoria-dodaj','rola-dodaj'])assert.ok(names.includes(name));
});

for(const [key,preset] of Object.entries(serverPresets))test(`wariant ${key}: właściwe kanały i role, ponowienie bez duplikatów`,async()=>{
 const f=fixture();f.i.commandName='przebuduj-serwer';f.options.wariant=key;
 await f.system.command(f.i);
 assert.equal(f.channels.size,preset.categories.reduce((n,c)=>n+1+c.channels.length,0));
 assert.deepEqual([...f.roles.values()].map(r=>r.name).sort(),[...preset.roles].sort());
 assert.equal(f.deleted.length,0);assert.match(f.replies.at(-1).content,new RegExp(preset.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
 const count=f.channels.size; await f.system.command(f.i);assert.equal(f.channels.size,count);assert.equal(f.roles.size,preset.roles.length);
});
const normalize=name=>name.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('pl').replace(/[^\p{L}\p{N}]/gu,'');
const commandTextLength=json=>{
 const parts=[json.name,json.description];
 const walk=options=>{for(const option of options??[]){parts.push(option.name,option.description);for(const choice of option.choices??[])parts.push(choice.name,String(choice.value));walk(option.options);}};
 walk(json.options);
 return parts.join('').length;
};
test('brak wariantu zostawia domyślny układ 3',async()=>{
 const f=fixture();await f.system.command(f.i);assert.match(f.replies.at(-1).content,/3\. Rozbudowana społeczność/);assert.equal(f.channels.size,51);
});
test('warianty 1–4 zachowują dotychczasowe klucze, nazwy i kanały',()=>{
 assert.deepEqual(presetChoices.slice(0,4).map(choice=>[choice.value,choice.name]),[
  ['prosty','1. Prosty i czytelny'],['gaming','2. Gamingowy'],['spolecznosc','3. Rozbudowana społeczność'],['wydarzenia','4. Strefa z wydarzeniami'],
 ]);
 assert.equal(serverPresets.spolecznosc.categories,serverLayout);
 assert.deepEqual(serverPresets.prosty.roles,['👑 Właściciel','🛡️ Administrator','🛡️ Moderator','🎮 Gracz','🤖 Bot','👤 Gość']);
 assert.deepEqual(serverPresets.prosty.categories.map(category=>[category.name,category.channels.map(channel=>channel.name)]),[
  ['👋 START',['👋・powitania','📜・regulamin','✅・weryfikacja','💔・pożegnania']],
  ['💬 SPOŁECZNOŚĆ',['💬・ogólny','🤣・memy','💡・pomysły']],
  ['🔊 GŁOSOWE',['🚀・Lobby','🔊・Rozmowy']],
  ['🎫 POMOC',['🎫・zgłoszenia','🎫・poczekalnia']],
  ['🛡️ ADMINISTRACJA',['🛠️・administracja','🛡️・mod-chat','status-bota']],
 ]);
 assert.deepEqual(serverPresets.gaming.categories.map(category=>category.name),['👋 START','📢 INFORMACJE','🎮 GRY','🎲 ZABAWY','🔊 GŁOSOWE','🎫 POMOC','🛡️ ADMINISTRACJA','📜 LOGI']);
 assert.deepEqual(serverPresets.wydarzenia.categories.at(2).channels.map(channel=>channel.name),['📋・zapisy','⚔️・drużyny','🏅・wyniki']);
});
test('każda komenda pełnego układu udostępnia 20 wariantów w limitach Discorda',()=>{
 assert.equal(presetChoices.length,20);
 assert.ok(presetChoices.length<=25);
 assert.deepEqual(presetChoices.map(choice=>choice.value),Object.keys(serverPresets));
 const names=presetChoices.map(choice=>choice.name);
 assert.equal(new Set(names).size,20);
 assert.equal(new Set(presetChoices.map(choice=>choice.value)).size,20);
 for(let index=0;index<20;index++){
  assert.match(names[index],new RegExp(`^${index+1}\\. `));
  assert.equal(names[index],serverPresets[presetChoices[index].value].name);
  assert.ok(names[index].length>=1&&names[index].length<=100,names[index]);
  assert.ok(presetChoices[index].value.length>=1&&presetChoices[index].value.length<=100);
 }
 for(const command of serverBuilderCommands.slice(0,3)){
  const json=command.toJSON();
  const option=json.options.find(item=>item.name==='wariant');
  assert.equal(option.required,false);
  assert.equal(option.choices.length,20);
  assert.ok(option.choices.length<=25);
  assert.ok(option.description.length>=1&&option.description.length<=100);
  assert.match(option.description,/1-20/);
  assert.match(option.description,/3\. Rozbudowana społeczność/);
  assert.deepEqual(option.choices.map(({name,value})=>[value,name]),presetChoices.map(choice=>[choice.value,choice.name]));
  assert.ok(commandTextLength(json)<=4000,`${json.name} ma ${commandTextLength(json)} znaków treści`);
  assert.ok(JSON.stringify(json).length<=8000);
 }
});
test('każdy wariant mieści się w limitach kanałów i ról Discorda',()=>{
 const signatures=new Set();
 for(const [key,preset] of Object.entries(serverPresets)){
  assert.ok(preset.categories.length>=1&&preset.categories.length<=50,key);
  const total=preset.categories.reduce((sum,category)=>sum+1+category.channels.length,0);
  assert.ok(total<=500,key);
  const signature=[];
  for(const category of preset.categories){
   assert.equal(typeof category.name,'string',key);
   assert.ok(category.name.length>=1&&category.name.length<=100,category.name);
   assert.ok(category.channels.length>=1,category.name);
   const seen=new Set();
   for(const channel of category.channels){
    assert.ok(channel.name.length>=1&&channel.name.length<=100,channel.name);
    assert.ok(channel.type===ChannelType.GuildText||channel.type===ChannelType.GuildVoice,channel.name);
    const id=`${channel.type}:${normalize(channel.name)}`;
    assert.equal(seen.has(id),false,`${key}:${channel.name}`);
    seen.add(id);
    if(key==='obecny')assert.ok(channel.name.includes('\uFF5C')&&channel.name===channel.name.toLocaleLowerCase('pl'),channel.name);
    else assert.equal(channel.name.includes('\uFF5C'),false,channel.name);
   }
   signature.push(`${normalize(category.name)}:${[...seen].join(',')}`);
  }
  for(const role of preset.roles)assert.ok(role.length>=1&&role.length<=100,role);
  assert.equal(signatures.has(signature.join('|')),false,key);
  signatures.add(signature.join('|'));
 }
 assert.equal(signatures.size,20);
});
test('obecny styl obejmuje sekcje Strefy i domyślne kanały serwera',()=>{
 const obecny=serverPresets.obecny;
 const blob=obecny.categories.map(category=>`${category.name}\n${category.channels.map(channel=>channel.name).join('\n')}`).join('\n');
 for(const part of ['INFORMACJE','regulamin','SPOŁECZNOŚĆ','EKONOMIA','\uFF5Cekonomia','POZIOMY','rankingi','REKRUTACJA','POMOC','zgłoszenia','STREFA GŁOSOWA','utwórz-pokój','WYDARZENIA','konkursy','ADMINISTRACJA','LOGI'])assert.ok(blob.includes(part),part);
 assert.equal(obecny.categories.find(category=>category.name.includes('ADMINISTRACJA')).private,true);
 assert.equal(obecny.categories.find(category=>category.name.includes('LOGI')).private,true);
 assert.equal(obecny.categories.find(category=>category.name.includes('REKRUTACJA')).channels.find(channel=>channel.name.includes('podania')).private,true);
 const styled=new Set(obecny.categories.flatMap(category=>category.channels.map(channel=>normalize(channel.name))));
 for(const channel of serverLayout.flatMap(category=>category.channels))assert.ok(styled.has(normalize(channel.name)),channel.name);
});
test('warianty 6–20 mają własne strefy tematyczne',()=>{
 const themes={
  minecraft:/boxpvp|skyblock/,survival:/mapa-smp|handel-smp/,anarchia:/anarchia|bounty/,esport:/scrimy|drabinka/,
  streamer:/premiery|youtube/i,roleplay:/zasady-rp|Scena-RP/,klan:/rekrutacja-klanu|wojny-klanów/,handel:/aukcje|ranking-bogactwa/,
  minigry:/kółko-i-krzyżyk|zgadnij-liczbę/,muzyka:/playlisty|Karaoke/,technologia:/code-review|snippety/,anime:/fanart|spoilery/,
  vip:/przywileje|Salon-VIP/,nocny:/palety|playlista-nocna/,allinone:/aukcje|scrimy-ligi|Scena-główna/,
 };
 for(const [key,pattern] of Object.entries(themes)){
  const blob=serverPresets[key].categories.flatMap(category=>[category.name,...category.channels.map(channel=>channel.name)]).join('\n');
  assert.match(blob,pattern,key);
  assert.ok(serverPresets[key].categories.some(category=>!serverLayout.some(item=>item.name===category.name)),key);
 }
});
test('obecny styl zakłada prywatną administrację i kanały tylko do odczytu',async()=>{
 const f=fixture();f.i.commandName='przebuduj-serwer';f.options.wariant='obecny';await f.system.command(f.i);
 const admin=f.created.find(channel=>channel.name==='🛡️ ADMINISTRACJA');
 assert.ok(admin.permissionOverwrites.find(overwrite=>overwrite.id==='guild').deny.includes(P.ViewChannel));
 const rules=f.created.find(channel=>channel.name===`📜\uFF5Cregulamin`);
 assert.equal(rules.permissionOverwrites.find(overwrite=>overwrite.id==='guild').deny&P.SendMessages,P.SendMessages);
 assert.equal(Boolean(rules.permissionOverwrites.find(overwrite=>overwrite.id==='guild').allow?.includes?.(P.ViewChannel)),false);
 const verify=f.created.find(channel=>channel.name===`✅\uFF5Cweryfikacja`);
 const verifyEveryone=verify.permissionOverwrites.find(overwrite=>overwrite.id==='guild');
 assert.ok(verifyEveryone.allow.includes(P.ViewChannel));
 assert.ok(verifyEveryone.allow.includes(P.ReadMessageHistory));
 assert.ok(verifyEveryone.deny.includes(P.SendMessages));
 const general=f.created.find(channel=>channel.name===`💬\uFF5Cogólny`);
 assert.equal(general.permissionOverwrites,undefined);
 const online=f.created.find(channel=>channel.name===`🟢\uFF5Conline`);
 assert.equal(online.type,ChannelType.GuildVoice);
 assert.equal(online.permissionOverwrites.find(overwrite=>overwrite.id==='guild').deny&P.Connect,P.Connect);
});
test('nieznany wariant nie tworzy niczego',async()=>{
 const f=fixture();f.options.wariant='brak';await f.system.command(f.i);assert.equal(f.channels.size,0);assert.equal(f.roles.size,0);
 assert.match(f.replies.at(-1).content,/20 dostępnych wariantów/);
});
