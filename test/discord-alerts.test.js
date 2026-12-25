import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.js';
import {discordCommands,discordInteraction,deliverAlerts} from '../src/discord.js';
import {WR_CHECKPOINTS} from '../src/wr-checkpoints.js';
import {profileKey} from '../src/domain.js';

const P={map:'der-eisendrache',category:'Mega Gums',players:1,timing:'RealTime'};
const NOW=1791170000000;
function fixture(t){const store=new Store(':memory:',()=>NOW);t.after(()=>store.close());const {player}=store.register('Player1');return {store,player};}
function event(overrides={}){return {attemptId:'attempt-001',sequence:1,profile:P,phase:'Running',index:1,elapsedMs:285000,current:'Rocket',splits:[{index:0,name:'Bow',ms:283000}],observedAt:NOW,...overrides};}
const command=(options,permissions='32')=>({type:2,data:{name:'track-alert',options:Object.entries(options).map(([name,value])=>({name,value}))},guild_id:'123456',channel_id:'234567',member:{permissions}});

test('Origins Staves Ultimated resolves to Upgrade in split alerts, commands and reset replies',async t=>{
 for(const hint of [{},{autosplitNames:['Staves Ultimated','End']},{manualNames:['Upgrade','End']}]){
  const {store,player}=fixture(t),profile={...P,map:'origins'};
  store.subscribe({guild:'123456',channel:'234567',player:player.id,profile,split:'Upgrade',mode:'milestone'});
  const messages=[];
  const fetcher=async(url,options)=>{if(url.endsWith('/emojis'))return {ok:true,json:async()=>[]};messages.push(JSON.parse(options.body));return {ok:true,json:async()=>({id:String(100000000+messages.length)})};};
  store.ingest(player.id,event({profile,elapsedMs:1600000,current:'End',splits:[{index:0,name:'Staves Ultimated',ms:1590000}],...hint}));
  await deliverAlerts(store,'test',fetcher);
  assert.equal(messages.length,1);assert.match(messages[0].content,/\nUpgrade: 26:30 RTA/);
  assert.match(store.answer('!splits @Player1'),/Upgrade/);
  store.ingest(player.id,event({profile,attemptId:'idle-001',phase:'NotRunning',index:0,elapsedMs:0,splits:[],resetEvent:true}));
  await deliverAlerts(store,'test',fetcher);
  assert.equal(messages.length,2);assert.match(messages[1].content,/after Upgrade\./);
  assert.doesNotMatch(messages.map(m=>m.content).join('\n'),/Staves Ultimated/);
 }
});

test('Victis Discord alerts default to Bank Richtofen and honor explicit categories',t=>{
 const {store}=fixture(t);
 for(const map of ['bo2-tranzit','bo2-die-rise','bo2-buried']){
  discordInteraction(store,command({player:'*',split:'End',map}));
  discordInteraction(store,command({player:'*',split:'End',map,category:'No Bank Maxis'}));
 }
 assert.deepEqual(store.list('subscriptions').map(s=>s.profile.category),['Bank Richtofen','No Bank Maxis','Bank Richtofen','No Bank Maxis','Bank Richtofen','No Bank Maxis']);
});

test('delivered split alert gets one reset reply without mentions, with timing and server emoji',async t=>{
 const {store,player}=fixture(t);
 store.subscribe({guild:'123456',channel:'234567',role:'345678',player:player.id,profile:P,split:'Bow',mode:'milestone'});
 const messages=[];
 const fetcher=async(url,options)=>{if(url.endsWith('/emojis'))return {ok:true,json:async()=>[{id:'123456789',name:'rip',available:true,roles:[]}]};messages.push(JSON.parse(options.body));return {ok:true,json:async()=>({id:String(100000000+messages.length)})};};
 store.ingest(player.id,event());await deliverAlerts(store,'test',fetcher);
 store.ingest(player.id,event({attemptId:'idle-001',phase:'NotRunning',index:0,elapsedMs:0,splits:[],resetEvent:true}));
 await deliverAlerts(store,'test',fetcher);
 assert.equal(messages.length,2);assert.match(messages[1].content,/^Player1.*\nReset at 4:45 RTA after Bow\./s);
 assert.doesNotMatch(messages[1].content,/<@/);
 assert.doesNotMatch(messages[1].content,/Watch live:|Currently Offline/);
 assert.match(messages[0].content,/Currently Offline/);
 assert.ok(messages[1].content.endsWith('<:rip:123456789>'));assert.deepEqual(messages[1].allowed_mentions,{parse:[],roles:[],replied_user:false});
 assert.deepEqual(messages[1].message_reference,{message_id:'100000001',channel_id:'234567',fail_if_not_exists:true});
 store.ingest(player.id,event({attemptId:'idle-001',sequence:2,phase:'NotRunning',index:0,elapsedMs:0,splits:[]}));await deliverAlerts(store,'test',fetcher);assert.equal(messages.length,2);
});

test('reset after an unannounced later split replies to the first alert with latest checkpoint',async t=>{
 const {store,player}=fixture(t),profile={...P,map:'origins'};
 store.subscribe({guild:'123456',channel:'234567',role:'345678',player:player.id,profile,split:'Fire Enter',mode:'milestone'});
 store.subscribe({guild:'123456',channel:'234567',player:player.id,profile,split:'Ice Leave',mode:'under',thresholdMs:1140000});
 const messages=[];
 const fetcher=async(url,options)=>{
  if(url.endsWith('/emojis'))return {ok:true,json:async()=>[]};
  messages.push(JSON.parse(options.body));return {ok:true,json:async()=>({id:String(100000000+messages.length)})};
 };
 const first={index:0,name:'Fire Enter',ms:682000};
 store.ingest(player.id,event({profile,elapsedMs:682000,splits:[first]}));
 await deliverAlerts(store,'test',fetcher);
 assert.equal(messages.length,1);
 store.ingest(player.id,event({profile,sequence:2,index:2,elapsedMs:1145000,splits:[first,{index:1,name:'Ice Leave',ms:1141000}]}));
 await deliverAlerts(store,'test',fetcher);
 assert.equal(messages.length,1,'Ice Leave misses threshold, but the run remains eligible for a reset reply');
 store.ingest(player.id,event({profile,attemptId:'idle-001',phase:'NotRunning',index:0,elapsedMs:0,splits:[],resetEvent:true}));
 await deliverAlerts(store,'test',fetcher);
 assert.equal(messages.length,2);
 assert.match(messages[1].content,/Reset at 19:05 RTA after Ice Leave\./);
 assert.deepEqual(messages[1].message_reference,{message_id:'100000001',channel_id:'234567',fail_if_not_exists:true});
 assert.deepEqual(messages[1].allowed_mentions,{parse:[],roles:[],replied_user:false});
 store.ingest(player.id,event({profile,attemptId:'idle-001',sequence:2,phase:'NotRunning',index:0,elapsedMs:0,splits:[]}));
 await deliverAlerts(store,'test',fetcher);
 assert.equal(messages.length,2,'idle heartbeats do not repeat the reset');
});

test('reset follow-ups exclude unsent alerts, unconfirmed ends, undo and private runners',async t=>{
 for(const variant of ['unsent','unconfirmed','undo','private']){
 const {store,player}=fixture(t);store.subscribe({guild:'123456',channel:'234567',player:player.id,profile:P,split:'Bow',mode:'milestone'});
 store.ingest(player.id,event());
 if(variant!=='unsent')await deliverAlerts(store,'test',async()=>({ok:true,json:async()=>({id:'100000001'})}));
 if(variant==='undo')store.ingest(player.id,event({sequence:2,index:0,splits:[]}));
 if(variant==='private')store.privacy(store.get('players',player.id),false);
 store.ingest(player.id,event({attemptId:'idle-001',phase:'NotRunning',index:0,elapsedMs:0,splits:[],resetEvent:variant!=='unconfirmed',observedAt:NOW}));
 assert.equal(store.list('outbox').filter(j=>j.type==='reset').length,0,variant);
 }
});
test('WR alerts use resolved autosplitter and timing names instead of custom names',t=>{
 for(const hint of [true,false]){
  const {store,player}=fixture(t),r=WR_CHECKPOINTS.find(r=>profileKey(r.profile)===profileKey(P));
  store.put('metadata',`zwr:${profileKey(P)}`,{recordId:r.recordId,holder:r.holder,ms:r.listedMs});
  store.subscribe({guild:'123456',channel:'234567',player:'*',profile:P,split:'Bow',mode:'wr'});
  store.ingest(player.id,event({elapsedMs:270000,splits:[{index:0,name:'My custom split',ms:270000}],...(hint?{autosplitNames:['Bow','Rocket']}:{})}));
  assert.match(store.list('outbox')[0]?.content??'',/Bow: 4:30 RTA\n~0:07 ahead of WR Split/);
  if(hint)assert.match(store.answer('!pace @Player1'),/7 seconds ahead of WR split/);
 }
});

test('missing WR split times explain why without inventing a comparison',t=>{
 const {store,player}=fixture(t),r=WR_CHECKPOINTS.find(r=>profileKey(r.profile)===profileKey(P));
 store.put('metadata',`zwr:${profileKey(P)}`,{recordId:r.recordId,holder:r.holder,ms:r.listedMs});
 store.subscribe({guild:'123456',channel:'234567',player:'*',profile:P,split:'Custom milestone',mode:'milestone'});
 store.ingest(player.id,event({elapsedMs:5000,splits:[{index:0,name:'Custom milestone',ms:5000}]}));
 const message="WR Split Unavaliable: Split name can't be found.";
 assert.ok(store.list('outbox')[0].content.includes(message));
 assert.ok(store.answer('!pace @Player1').includes(message));
});
test('existing Exit alert rules still match custom Revelations Beast Exit splits',t=>{
 const {store,player}=fixture(t),profile={...P,map:'revelations'};
 const sub=store.subscribe({guild:'123456',channel:'234567',player:player.id,profile,split:'Exit',mode:'milestone'});
 store.put('subscriptions',sub.id,{...sub,split:'exit'});
 store.ingest(player.id,event({profile,index:1,elapsedMs:500000,splits:[{index:0,name:'My custom name',ms:500000}],manualNames:['Exit']}));
 assert.match(store.list('outbox')[0].content,/Beast Exit: 8:20/);
});

test('alerts match split aliases in both the alert and the runner splits',t=>{
  const {store,player}=fixture(t);
  const sub=store.subscribe({guild:'123456',channel:'234567',role:'345678',player:player.id,profile:P,split:'Round 7',mode:'milestone'});assert.equal(sub.split,'crackle');
  store.ingest(player.id,event());assert.equal(store.list('outbox').length,0);
  store.ingest(player.id,event({sequence:2,index:2,elapsedMs:452000,current:'TP',splits:[{index:0,name:'Bow',ms:283000},{index:1,name:'R7 End',ms:451000}]}));
  const [job]=store.list('outbox');assert.equal(job.role,'345678');assert.match(job.content,/Crackle: 7:31/);
  store.ingest(player.id,event({sequence:3,index:2,elapsedMs:460000,current:'TP',splits:[{index:0,name:'Bow',ms:283000},{index:1,name:'R7 End',ms:451000}]}));assert.equal(store.list('outbox').length,1);
});
test('a custom split name still matches the runner\'s exact LiveSplit name',t=>{
  const {store,player}=fixture(t);store.subscribe({guild:'123456',channel:'234567',player:player.id,profile:P,split:'Wisps',mode:'milestone'});
  store.ingest(player.id,event({splits:[{index:0,name:'wisps',ms:283000}]}));assert.equal(store.list('outbox').length,1);
});
test('/track-alert defaults to every completion and accepts an explicit map for any runner',t=>{
  const {store}=fixture(t);
  assert.match(discordInteraction(store,command({player:'*',split:'Boss'})).data.content,/Choose a map/);
  const reply=discordInteraction(store,command({player:'*',split:'Boss',role:'345678',map:'der-eisendrache'}));
  assert.match(reply.data.content,/any public runner \/ Boss Enter \/ BO3 · Der Eisendrache.*Mega Gums.*<@&345678>/);assert.deepEqual(reply.data.allowed_mentions,{parse:[]});
  const [sub]=store.list('subscriptions');assert.deepEqual([sub.player,sub.split,sub.mode,sub.role,sub.channel],['*','boss enter','milestone','345678','234567']);assert.equal(profileKey(sub.profile),profileKey(P));
  assert.match(discordInteraction(store,command({player:'Player1',split:'Bow'})).data.content,/Choose a map/);
  assert.match(discordInteraction(store,command({player:'Player1',split:'Bow',map:'shangri-la'})).data.content,/Any%/);
  assert.match(discordInteraction(store,command({player:'Player1',split:'Wisps',map:'der-eisendrache'})).data.content,/not a standard split/);
  assert.match(discordInteraction(store,command({player:'Player1',split:'Bow',map:'der-eisendrache',mode:'under'})).data.content,/threshold/);
  assert.equal(store.list('subscriptions').length,3);
});
test('/track-alert uses the runner\'s current profile and keeps required options first',t=>{
  const {store,player}=fixture(t);store.ingest(player.id,event({profile:{...P,category:'Classic Gums'}}));
  discordInteraction(store,command({player:'Player1',split:'Rocket'}));assert.equal(store.list('subscriptions')[0].profile.category,'Classic Gums');
  const options=discordCommands.find(c=>c.name==='track-alert').options;
  assert.ok(options.every((o,i)=>o.required||options.slice(i).every(v=>!v.required)));assert.ok(options.find(o=>o.name==='map').autocomplete===true);
});
test('wr alerts use reviewed WR splits when no benchmark is configured',t=>{
  const {store,player}=fixture(t);const record=WR_CHECKPOINTS.find(r=>profileKey(r.profile)===profileKey(P));
  store.put('metadata',`zwr:${profileKey(P)}`,{recordId:record.recordId,holder:record.holder,ms:record.listedMs});
  store.subscribe({guild:'123456',channel:'234567',player:'*',profile:P,split:'bow',mode:'wr'});
  store.ingest(player.id,event());assert.equal(store.list('outbox').length,0);
  store.ingest(player.id,event({attemptId:'attempt-002',elapsedMs:271000,splits:[{index:0,name:'Bow',ms:270000}]}));
  assert.match(store.list('outbox')[0].content,/~0:07 ahead of WR/);
  assert.doesNotMatch(store.list('outbox')[0].content,/reviewed WR split|configured WR split/);
});

test('new Rocket and Beast Enter WR splits drive Discord alerts and pace',t=>{
 for(const [map,name,ms] of [['der-eisendrache','Rocket',345000],['revelations','Beast Enter',404000]]){
 const {store,player}=fixture(t),profile={...P,map},r=WR_CHECKPOINTS.find(r=>r.profile.map===map);
 store.put('metadata',`zwr:${profileKey(profile)}`,{recordId:r.recordId,holder:r.holder,ms:r.listedMs});
 store.subscribe({guild:'123456',channel:'234567',player:'*',profile,split:name,mode:'wr'});
 store.ingest(player.id,event({profile,elapsedMs:ms-1000,splits:[{index:0,name,ms:ms-1000}]}));
 assert.match(store.list('outbox')[0].content,/~0:01 ahead of WR Split/);
 assert.match(store.answer('!pace @Player1'),/1 second ahead of WR split/);
 }
});


test('delayed confirmed reset closes a delivered ping once, including delayed delivery',async t=>{
 const {store,player}=fixture(t);let now=NOW;store.clock=()=>now;
 store.subscribe({guild:'123456',channel:'234567',player:player.id,profile:P,split:'Bow',mode:'milestone'});
 const messages=[];
 const fetcher=async(url,options)=>{
  if(url.endsWith('/emojis'))return {ok:true,json:async()=>[]};
  messages.push(JSON.parse(options.body));return {ok:true,json:async()=>({id:String(100000000+messages.length)})};
 };
 store.ingest(player.id,event());await deliverAlerts(store,'test',fetcher);
 now+=33*60000;
 store.ingest(player.id,event({sequence:2,elapsedMs:1980000,observedAt:now-120000,suppressAlerts:true}));
 const reset=event({attemptId:'idle-delayed',phase:'NotRunning',index:0,elapsedMs:0,splits:[],resetEvent:true,observedAt:now-90000,suppressAlerts:true});
 store.ingest(player.id,reset);
 assert.equal(store.list('outbox').filter(j=>j.type==='reset').length,1);
 now+=180000;await deliverAlerts(store,'test',fetcher);
 assert.equal(messages.length,2);
 assert.match(messages[1].content,/Reset at 33:00 RTA after Bow/);
 assert.equal(messages[1].message_reference.message_id,'100000001');
 assert.doesNotMatch(messages[1].content,/<@|Watch live:|Currently Offline/);
 store.ingest(player.id,{...reset,sequence:2});await deliverAlerts(store,'test',fetcher);
 assert.equal(messages.length,2);
});

test('one reset per run and channel replies to latest ping, isolating players and attempts',async t=>{
 const {store,player}=fixture(t),other=store.register('Player2').player;
 for(const channel of ['234567','234568'])for(const split of ['Bow','Rocket'])store.subscribe({guild:'123456',channel,player:'*',profile:P,split,mode:'milestone'});
 const messages=[];
 const fetcher=async(url,options)=>{
  if(url.endsWith('/emojis'))return {ok:true,json:async()=>[]};
  const id=String(100000001+messages.length);messages.push({id,url,...JSON.parse(options.body)});return {ok:true,json:async()=>({id})};
 };
 for(const runner of [player,other]){
  store.ingest(runner.id,event());await deliverAlerts(store,'test',fetcher);
  store.ingest(runner.id,event({sequence:2,index:2,elapsedMs:345000,splits:[{index:0,name:'Bow',ms:283000},{index:1,name:'Rocket',ms:344000}]}));await deliverAlerts(store,'test',fetcher);
 }
 for(const runner of [player,other]){
  const attempt=store.get('players',runner.id).activeAttempt;
  const latest=store.list('outbox').filter(j=>j.attempt===attempt&&j.split.index===1);
  store.ingest(runner.id,event({attemptId:'idle-001',phase:'NotRunning',index:0,elapsedMs:0,splits:[],resetEvent:true}));
  const resets=store.list('outbox').filter(j=>j.type==='reset'&&j.attempt===attempt);
  assert.equal(resets.length,2);
  for(const reset of resets)assert.equal(reset.replyTo,latest.find(j=>j.channel===reset.channel).messageId);
  await deliverAlerts(store,'test',fetcher);
 }
 assert.equal(messages.filter(m=>m.message_reference).length,4,'both players get one reply in each channel');
 store.ingest(player.id,event({attemptId:'attempt-002'}));await deliverAlerts(store,'test',fetcher);
 store.ingest(player.id,event({attemptId:'idle-002',phase:'NotRunning',index:0,elapsedMs:0,splits:[],resetEvent:true}));await deliverAlerts(store,'test',fetcher);
 assert.equal(messages.filter(m=>m.message_reference).length,6,'another attempt on the same map gets its own replies');
 store.ingest(player.id,event({attemptId:'idle-002',sequence:2,phase:'NotRunning',index:0,elapsedMs:0,splits:[]}));await deliverAlerts(store,'test',fetcher);
 assert.equal(messages.filter(m=>m.message_reference).length,6);
});

test('completion alerts ignore split thresholds, deduplicate channels and survive the next attempt',async t=>{
 const {store,player}=fixture(t);
 for(const split of ['Bow','End'])store.subscribe({guild:'123456',channel:'234567',role:'345678',player:'*',profile:P,split,mode:'under',thresholdMs:10000});
 store.subscribe({guild:'123456',channel:'234568',player:player.id,profile:P,split:'Rocket',mode:'milestone'});
 const finish=event({phase:'Ended',complete:true,index:2,elapsedMs:600000,splits:[{index:0,name:'Bow',ms:283000},{index:1,name:'End',ms:600000}]});
 store.ingest(player.id,finish);
 store.ingest(player.id,{...finish,sequence:2});
 assert.equal(store.list('outbox').filter(j=>j.type==='finish').length,2);
 store.ingest(player.id,event({attemptId:'idle-001',phase:'NotRunning',index:0,elapsedMs:0,splits:[]}));
 const messages=[];
 await deliverAlerts(store,'test',async(url,options)=>{messages.push(JSON.parse(options.body));return {ok:true,json:async()=>({id:'100000001'})};});
 assert.equal(messages.length,2);
 assert.match(messages[0].content,/Run completed: 10:00 RTA/);
 assert.deepEqual(messages[0].allowed_mentions.roles,['345678']);
 assert.equal(messages[0].content.match(/<@&345678>/g).length,1);
 await deliverAlerts(store,'test',async()=>{throw Error('duplicate');});
 assert.equal(store.list('outbox').filter(j=>j.type==='finish'&&j.status==='sent').length,2);
});

test('completion alerts exclude practice, private, incomplete and replayed finishes',t=>{
 for(const variant of ['practice','private','incomplete','replay']){
  const {store,player}=fixture(t);
  store.subscribe({guild:'123456',channel:'234567',player:'*',profile:P,split:'Bow',mode:'milestone'});
  if(variant==='private')store.privacy(store.get('players',player.id),false);
  store.ingest(player.id,event({phase:'Ended',complete:variant!=='incomplete',practice:variant==='practice',observedAt:variant==='replay'?NOW-60000:NOW,index:1,elapsedMs:600000,splits:[{index:0,name:'End',ms:600000}]}));
  assert.equal(store.list('outbox').filter(j=>j.type==='finish').length,0,variant);
 }
});

test('monitor copies successful split/reset/finish alerts silently without recursion',async t=>{
 const {store,player}=fixture(t);store.discordMonitorChannel='999999';
 store.subscribe({guild:'123456',channel:'234567',role:'345678',player:'*',profile:P,split:'Bow',mode:'milestone'});
 const messages=[];
 const fetcher=async(url,options)=>{if(url.endsWith('/emojis'))return {ok:true,json:async()=>[]};messages.push({url,body:JSON.parse(options.body)});return {ok:true,json:async()=>({id:String(100000000+messages.length)})};};
 store.ingest(player.id,event());await deliverAlerts(store,'test',fetcher);
 store.ingest(player.id,event({attemptId:'idle-001',phase:'NotRunning',index:0,elapsedMs:0,splits:[],resetEvent:true}));await deliverAlerts(store,'test',fetcher);
 store.ingest(player.id,event({attemptId:'attempt-002',phase:'Ended',complete:true,index:1,elapsedMs:600000,splits:[{index:0,name:'End',ms:600000}]}));await deliverAlerts(store,'test',fetcher);
 const copies=messages.filter(m=>m.url.includes('/999999/'));
 assert.equal(copies.length,3);assert.match(copies[0].body.content,/Bow:/);assert.match(copies[1].body.content,/Reset at/);assert.match(copies[2].body.content,/Run completed:/);
 for(const m of copies){assert.deepEqual(m.body.allowed_mentions,{parse:[],roles:[],users:[],replied_user:false});assert.equal(m.body.message_reference,undefined);}
 await deliverAlerts(store,'test',fetcher);assert.equal(messages.length,6);
});

test('monitor includes unmatched splits once and retries independently of original alert',async t=>{
 const {store,player}=fixture(t);store.discordMonitorChannel='999999';
 const messages=[];let fail=true;
 const fetcher=async(url,options)=>{messages.push({url,body:JSON.parse(options.body)});if(url.includes('/999999/')&&fail)return {ok:false,status:500};return {ok:true,json:async()=>({id:'100000001'})};};
 store.ingest(player.id,event());store.ingest(player.id,event({sequence:2}));
 assert.equal(store.list('outbox').length,1);await deliverAlerts(store,'test',fetcher);
 assert.match(messages[0].body.content,/no qualifying alert/);
 fail=false;const job=store.list('outbox')[0];job.nextTry=NOW;store.put('outbox',job.id,job);await deliverAlerts(store,'test',fetcher);assert.equal(store.list('outbox')[0].status,'sent');
 store.subscribe({guild:'123456',channel:'234567',player:'*',profile:P,split:'Rocket',mode:'milestone'});
 store.ingest(player.id,event({sequence:3,index:2,elapsedMs:600000,splits:[{index:0,name:'Bow',ms:283000},{index:1,name:'Rocket',ms:600000}]}));
 await deliverAlerts(store,'test',fetcher);
 assert.equal(messages.filter(m=>m.url.includes('/234567/')).length,1);assert.equal(messages.filter(m=>/Rocket:/.test(m.body.content)).length,2);
});

test('PB/WR finishes reach configured channels without a matching map and only mention matching map roles',async t=>{
 const {store,player}=fixture(t);
 const other={...P,map:'origins'};
 const add=(channel,profile,role,who='*')=>store.subscribe({guild:'123456',channel,role,player:who,profile,split:'End',mode:'under',thresholdMs:10000});
 add('234567',other,'999999');
 add('234568',{...P,category:'Classic Gums'},'345678');
 add('234568',other,'999999');
 add('234569',other,'999999','someoneelse');
 const disabled=add('234570',other,'999999');store.put('subscriptions',disabled.id,{...disabled,enabled:false});
 store.put('metadata','folder-pb:'+player.id+':'+profileKey(P),{pbMs:700000});
 store.put('metadata','zwr:'+profileKey(P),{ms:650000});
 store.ingest(player.id,event());
 const finish=event({sequence:2,phase:'Ended',complete:true,index:2,elapsedMs:600000,splits:[{index:0,name:'Bow',ms:283000},{index:1,name:'End',ms:600000}]});
 store.ingest(player.id,finish);store.ingest(player.id,{...finish,sequence:3});
 const jobs=store.list('outbox').filter(j=>j.type==='finish');assert.equal(jobs.length,2);store.clock=()=>NOW+30000;
 const messages=[];await deliverAlerts(store,'test',async(url,o)=>{messages.push({url,...JSON.parse(o.body)});return {ok:true,json:async()=>({id:'100000001'})};});
 assert.equal(messages.length,2);
 for(const m of messages)assert.match(m.content,/WR TIME BEATEN \/ NEW PB/);
 assert.deepEqual(messages.find(m=>m.url.includes('/234567/')).allowed_mentions.roles,[]);
 assert.doesNotMatch(messages.find(m=>m.url.includes('/234567/')).content,/<@/);
 assert.deepEqual(messages.find(m=>m.url.includes('/234568/')).allowed_mentions.roles,['345678']);
});

test('ordinary finishes do not broadcast to other maps and replayed record finishes do not expand destinations',t=>{
 for(const replay of [false,true]){
 const {store,player}=fixture(t);
 store.subscribe({guild:'123456',channel:'234567',player:'*',profile:{...P,map:'origins'},split:'End',mode:'milestone'});
 store.put('metadata','folder-pb:'+player.id+':'+profileKey(P),{pbMs:replay?700000:500000});
 if(!replay)store.ingest(player.id,event());
 store.ingest(player.id,event({sequence:2,phase:'Ended',complete:true,index:2,elapsedMs:600000,splits:[{index:0,name:'Bow',ms:283000},{index:1,name:'End',ms:600000}]}));
 assert.equal(store.list('outbox').filter(j=>j.type==='finish').length,0);
 }
});

test('Discord PB/WR wait 30 seconds and cancel undo/reset instead of announcing accidental finishes',async t=>{
 for(const action of ['none','undo','reset']){
 const {store,player}=fixture(t);let now=NOW;store.clock=()=>now;
 store.subscribe({guild:'123456',channel:'234567',player:'*',profile:P,split:'End',mode:'milestone'});
 store.put('metadata','folder-pb:'+player.id+':'+profileKey(P),{pbMs:700000});
 store.put('metadata','zwr:'+profileKey(P),{ms:650000});
 store.ingest(player.id,event());
 const finish=event({sequence:2,phase:'Ended',complete:true,index:2,elapsedMs:600000,splits:[{index:0,name:'Bow',ms:283000},{index:1,name:'End',ms:600000}]});
 store.ingest(player.id,finish);
 const sent=[];const deliver=()=>deliverAlerts(store,'test',async(_,o)=>{sent.push(JSON.parse(o.body));return {ok:true,json:async()=>({id:'100000001'})};});
 await deliver();now+=29999;await deliver();assert.equal(sent.length,0);
 if(action==='undo')store.ingest(player.id,event({sequence:3,observedAt:now}));
 if(action==='reset')store.ingest(player.id,event({attemptId:'reset-001',phase:'NotRunning',index:-1,elapsedMs:0,splits:[],observedAt:now}));
 now++;await deliver();assert.equal(sent.length,action==='none'?1:0);
 if(action==='undo'){store.ingest(player.id,{...finish,sequence:4,observedAt:now});now+=30000;await deliver();assert.equal(sent.length,0);}
 }
});
