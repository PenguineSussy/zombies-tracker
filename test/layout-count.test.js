import test from 'node:test';
import assert from 'node:assert/strict';
import {ENABLED_MAPS,checkSegments,snapshot,profileLabel} from '../src/domain.js';
import {replyProfile} from '../src/reply-format.js';
test('Only Classified and The Giant allow a single timer',()=>{
 for(const m of ENABLED_MAPS){
  if(['the-giant','bo4-classified'].includes(m.id))checkSegments(m.id,1);
  else assert.throws(()=>checkSegments(m.id,1),/split/);
  checkSegments(m.id,2);
  assert.throws(()=>checkSegments(m.id,0));
  const p={map:m.id,category:'Standard'};
  for(const label of [profileLabel(p),replyProfile(p)])assert.ok(label.startsWith(m.game.toUpperCase()+' · '+m.name));
 }
});
test('The full layout count applies before the first split',()=>{
 const input={attemptId:'layout-test',sequence:1,phase:'Running',index:0,elapsedMs:5000,splits:[],profile:{map:'der-eisendrache',category:'Mega Gums'},segmentCount:1};
 assert.throws(()=>snapshot(input),/split/);
 assert.equal(snapshot({...input,segmentCount:2}).segmentCount,2);
 assert.equal(snapshot({...input,profile:{map:'the-giant',category:'Mega Gums'}}).segmentCount,1);
 assert.equal(snapshot({...input,profile:{map:'bo4-classified',category:'Classics'}}).segmentCount,1);
});
