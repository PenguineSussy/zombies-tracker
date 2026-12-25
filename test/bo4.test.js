import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ENABLED_MAPS,profile,profileKey,parseCommand,snapshot} from '../src/domain.js';
import {Store} from '../src/store.js';
import {bo4Splits} from '../src/bo4-splits.js';
import {BO4_WR_SPLITS} from '../src/bo4-wr-splits.js';
import {wrSplitLookup} from '../src/wr-checkpoints.js';
import {resolveSplits} from '../src/split-rules.js';
import {discordCheckpoints} from '../src/discord-site.js';
import {discordInteraction,discordCommands} from '../src/discord.js';
const records=JSON.parse(readFileSync(new URL('../src/zwr-baseline.json',import.meta.url)));
test('BO4 eight maps use isolated Solo IGT profiles and exact categories',()=>{
 assert.equal(ENABLED_MAPS.filter(m=>m.game==='bo4').length,8);
 for(const r of BO4_WR_SPLITS){assert.equal(r.profile.timing,'GameTime');assert.equal(r.profile.game,'bo4');assert.throws(()=>profile({...r.profile,category:'Mega Gums'}));assert.throws(()=>profile({...r.profile,timing:'RealTime'}));assert.throws(()=>profile({...r.profile,players:2}));}
 assert.equal(parseCommand('!wr BOTD All Elixirs').profile.map,'bo4-blood-of-the-dead');assert.equal(parseCommand('!wr BO4 IX').profile.category,'Classics');
});
test('BO4 WR times are bound to exact records, and missing splits stay absent',()=>{
 const store=new Store();try{assert.equal(BO4_WR_SPLITS.length,16);for(const r of records)store.put('metadata',r.id,r);
 for(const r of BO4_WR_SPLITS){for(const s of r.splits)assert.equal(wrSplitLookup(store,r.profile,s.name).split.ms,s.ms);const id='zwr:'+profileKey(r.profile),record=store.get('metadata',id);store.put('metadata',id,{...record,recordId:'different'});assert.equal(wrSplitLookup(store,r.profile,'End').split,null);store.put('metadata',id,record);}
 const p=profile({map:'bo4-voyage-of-despair',category:'All Elixirs'});assert.equal(wrSplitLookup(store,p,'Artifact').split,null);
 assert.deepEqual(discordCheckpoints('bo4-classified','Classics'),['End']);assert.ok(!bo4Splits(p).some(s=>s.name==='Artifact'));
 }finally{store.close();}
});
test('BO4 captures IGT and secondary RTA, custom aliases without timing guesses',()=>{
 const p=profile({map:'bo4-ix',category:'Classics'});
 const s=snapshot({attemptId:'bo4-test-001',sequence:1,profile:p,phase:'Running',index:1,elapsedMs:400000,current:'Danu',splits:[{index:0,name:'Round 10',ms:374000}],realTime:{elapsedMs:420000,splits:[{index:0,name:'Round 10',ms:390000}]}});
 assert.equal(s.splits[0].ms,374000);assert.equal(s.realTime.splits[0].ms,390000);
 const rows=resolveSplits(p,[{name:'custom',ms:374000},{name:'bread',manualName:'Danu',ms:797000}]);assert.equal(rows[0].needsAlias,true);assert.equal(rows[1].displayName,'Danu');
});
test('BO4 commands and Discord map autocomplete remain within platform limits',()=>{
 const store=new Store();try{for(const r of records)store.put('metadata',r.id,r);assert.match(store.answer('!wr IX Classics'),/NycFlocka_.*Published: September 4, 2026/);assert.match(store.answer('!wr BOTD All Elixirs'),/Published: May 28, 2026/);assert.match(store.answer('!wr Voyage All Elixirs'),/33:58/);}
 finally{store.close();}
 const result=discordInteraction(null,{type:4,data:{name:'track-alert',options:[{name:'map',focused:true,value:'bo4'}]}});assert.equal(result.type,8);assert.equal(result.data.choices.length,8);assert.ok(result.data.choices.some(c=>c.value==='bo4-classified'));for(const c of discordCommands)for(const o of c.options??[])assert.ok((o.choices??[]).length<=25);
});

test('manual BO4 runs are visible and isolated from measured IGT',()=>{
 const store=new Store(':memory:');
 try {
 const {player}=store.register('ManualTest');
 const measured=profile({map:'bo4-dead-of-the-night',category:'Classics'});
 const manual=profile({...measured,timing:'RealTime',manual:true});
 assert.notEqual(profileKey(manual),profileKey(measured));
 for(const r of records)store.put('metadata',r.id,r);
 assert.equal(wrSplitLookup(store,manual,'Bell').split,null);
 const start={attemptId:'manual-bo4',sequence:1,profile:manual,phase:'Running',index:0,elapsedMs:12000,current:'Bell',splits:[]};
 store.ingest(player.id,start);
 assert.equal(store.view(player.id).status,'Running');
 assert.match(store.answer('!current ManualTest'),/0:12 IGT/);
 assert.ok(!store.answer('!current ManualTest').includes('(manual)'));
 store.ingest(player.id,{...start,phase:'Ended',sequence:2,index:1,current:null,complete:true,splits:[{index:0,name:'Bell',ms:12000}]});
 assert.equal(store.best(player,'Bell','alltime',measured),null);
 } finally {store.close();}
});
