import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.js';
import {profile} from '../src/domain.js';
import {ChatResponder} from '../src/chat.js';
import {discordInteraction} from '../src/discord.js';
import {connections} from '../src/chat-connections.js';
test('large histories use bounded session scans and single-pass split bests across chat commands',t=>{
 const now=1700000000000,store=new Store(':memory:',()=>now);t.after(()=>store.close());
 const p=store.register('Runner').player;p.profile=profile({map:'der-eisendrache',category:'Mega Gums'});p.sessionId='current';p.sessionStarted=now-600000;p.lastSeen=now;p.activeAttempt='active';store.savePlayer(p);
 const row=(i,sessionId)=>({id:'run'+i,player:p.id,sessionId,profile:p.profile,phase:'Ended',complete:true,practice:false,elapsedMs:500000+i,startedAt:now-60000,updatedAt:now,activityAt:now,splits:[{index:0,name:'Bow',ms:100000+i},{index:1,name:'Rocket',ms:300000+i}]});
 store.transaction(()=>{
  for(let i=0;i<12000;i++)store.saveAttempt(row(i,i<11000?'old':'current'));
  store.saveAttempt({...row(12000,'current'),id:'active',phase:'Running',complete:false});
  store.saveAttempt({...row(12001,'current'),id:'superseded',supersededBy:'active',activityAt:now+9999999});
  for(let i=0;i<2000;i++)store.put('metadata','archive'+i,{kind:'rejected-addon-upload',snapshot:'x'.repeat(1024)});
  store.put('metadata','chat-connection:twitch:runner',{kind:'chat-connection',provider:'twitch',player:p.id,target:'12345',connected:true,enabled:true});
 });
 // Commands must not materialize the whole history or unrelated metadata.
 store.attempts=()=>{throw Error('Whole history loaded');};
 const list=store.list.bind(store);store.list=table=>{assert.notEqual(table,'metadata');return list(table);};
 let windows=0,rows=0;const window=store.sessionWindow.bind(store),iterate=store.attemptRows.bind(store);
 store.sessionWindow=(...args)=>{windows++;return window(...args);};
 store.attemptRows=function*(...args){for(const a of iterate(...args)){rows++;yield a;}};
 const start=performance.now(),session=store.answer('!session Runner');
 assert.match(session,/1001 attempts/);assert.ok(windows<=3,`session windows: ${windows}`);assert.ok(rows<=2100,`session rows: ${rows}`);
 assert.equal(store.sessionWindow(p).endedAt,null);
 rows=0;const all=store.answer('!splits Runner alltime');assert.match(all,/Rocket/);assert.ok(rows<=12001,`alltime rows: ${rows}`);
 for(const cmd of ['!current Runner','!pb Runner DE','!sessionpb Runner','!best Runner Rocket alltime','!best Runner Rocket session','!splits Runner session','!pace Runner','!wr DE','!help'])assert.equal(typeof store.answer(cmd),'string',cmd);
 for(const provider of ['twitch','youtube']){
  const responder=new ChatResponder(store,450,()=>now,()=>15,provider);
  assert.match(responder.respond('12345','viewer',provider,'!session Runner'),/1001 attempts/);
 }
 const discord=discordInteraction(store,{type:2,data:{name:'session',options:[{name:'player',value:'Runner'}]}});assert.match(discord.data.content,/1001 attempts/);
 assert.equal(connections(store).length,1);
 for(const [name,b]of store.splitBests(p,'alltime')){const single=store.best(p,name,'alltime');assert.equal(b.ms,single.ms);assert.equal(b.bestSegmentMs,single.bestSegmentMs);}
 t.diagnostic(`Large-history command checks: ${Math.round(performance.now()-start)} ms total`);
});
