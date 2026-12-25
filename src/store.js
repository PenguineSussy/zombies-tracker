import {queueUnmatchedSplit} from './discord-monitor.js';
import {queueDiscordFinish} from './discord-finishes.js';
import {eligibleTime,eligibleRun} from './minimum-run.js';
import {queueDiscordReset} from './discord-resets.js';
import {replyProfile,duration,lastSeen,achievedDate,runTime,replyTiming as timingLabel} from './reply-format.js';
import {recordActivity} from './activity.js';
import {capturePacePB,paceAnswer} from './pace.js';
import {queueAnnouncements} from './announcements.js';
import {splitName,resolveSplits,resolveRecords,displayAttempt} from './split-rules.js';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { checkSegments, categoriesForMap, check, clean, key, snapshot, profile, profileKey, profileLabel, time, parseCommand, requireEnabledMap } from './domain.js';
import {streamLink} from './streams.js';
import {wrSplitLookup,missingWrSplit} from './wr-checkpoints.js';
import {routeSource,activeSource} from './source-routing.js';

const hash = token => createHash('sha256').update(String(token)).digest('hex');
const decode = row => row ? JSON.parse(row.body) : null;
export class Store {
  constructor(path = ':memory:', clock = Date.now) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.clock = clock; this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS attempts (id TEXT PRIMARY KEY, player TEXT NOT NULL, body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS attempts_player ON attempts(player);
      CREATE INDEX IF NOT EXISTS attempts_session ON attempts(player,json_extract(body,'$.sessionId'));
      CREATE INDEX IF NOT EXISTS attempts_map ON attempts(player,json_extract(body,'$.profile.map'));
      CREATE TABLE IF NOT EXISTS benchmarks (id TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS subscriptions (id TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS metadata (id TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS metadata_kind ON metadata(json_extract(body,'$.kind'));`);
  }
  importPB(p,input) {
    const selected=profile(input.profile);requireEnabledMap(selected.map);
    if(input.segmentCount!==undefined)checkSegments(selected.map,input.segmentCount);
    check(categoriesForMap(selected.map).includes(selected.category),'Unsupported map/category.');
    const valid=v=>v==null?null:(check(Number.isSafeInteger(v)&&eligibleTime(v)&&v<604800000,'Invalid PB time.'),v);
    const pbMs=valid(input.pbMs);check(pbMs!=null,'Missing PB.');
    const pbIgtMs=valid(input.pbIgtMs),pbRealTimeMs=valid(input.pbRealTimeMs);
    const id='folder-pb:'+p.id+':'+profileKey(selected),old=this.get('metadata',id);
    if(!old || pbMs<old.pbMs)this.put('metadata',id,{id,kind:'folder-pb',player:p.id,profile:selected,pbMs,pbIgtMs,pbRealTimeMs,observedAt:this.clock()});
    return {synced:true};
  }
  close() { this.db.close(); }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  get(table, id) { return decode(this.db.prepare(`SELECT body FROM ${table} WHERE id=?`).get(id)); }
  put(table, id, body) { this.db.prepare(`INSERT INTO ${table}(id,body) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body`).run(id, JSON.stringify(body)); }
  list(table) { return this.db.prepare(`SELECT body FROM ${table}`).all().map(decode); }
  listKind(kind) { return this.db.prepare("SELECT body FROM metadata WHERE json_extract(body,'$.kind')=?").all(kind).map(decode); }
  savePlayer(p) { this.db.prepare('UPDATE players SET body=? WHERE id=?').run(JSON.stringify(p), p.id); }
  saveAttempt(a) { this.db.prepare('INSERT INTO attempts(id,player,body) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(a.id, a.player, JSON.stringify(a)); }
  register(name) {
    check(typeof name === 'string' && /^[a-zA-Z0-9_]{3,30}$/.test(name), 'Username must be 3–30 letters, numbers, or underscores.');
    const id = name.toLowerCase(); check(!this.get('players', id), 'Username already registered.', 409);
    const token = randomBytes(32).toString('base64url');
    const p = { id, name, public: true, createdAt: this.clock(), lastSeen: null, sessionId: null, activeAttempt: null, profile: null };
    this.db.prepare('INSERT INTO players(id,token,body) VALUES(?,?,?)').run(id, hash(token), JSON.stringify(p));
    return { player: p, token };
  }
  authenticate(token) {
    check(typeof token === 'string' && token.length >= 32, 'Runner key required.', 401);
    const p = decode(this.db.prepare('SELECT body FROM players WHERE token=?').get(hash(token)));
    check(p, 'Invalid runner key.', 401); return p;
  }
  rotate(p) {
    const token = randomBytes(32).toString('base64url');
    this.db.prepare('UPDATE players SET token=? WHERE id=?').run(hash(token), p.id); return token;
  }
  privacy(p, isPublic) { check(typeof isPublic === 'boolean', 'public must be true or false.'); p.public = isPublic; this.savePlayer(p); return p; }
  streams(p, input) {
    check(typeof input.live === 'boolean', 'Choose whether your stream is live.');
    const accounts={};
    for(const provider of ['twitch','youtube']) {
      const values=input[provider+'Accounts']??[input[provider]??'',null,null];
      check(Array.isArray(values)&&values.length<=3,'You can add one main account and two alternates per platform.');
      accounts[provider]=[0,1,2].map(i=>{const value=values[i];check(value==null||(typeof value==='string'&&value.length<=500),'Invalid stream URL.');return streamLink(value,provider);});
      const urls=accounts[provider].filter(Boolean).map(s=>s.url);
      check(new Set(urls).size===urls.length,'Each account must use a different stream link.');
    }
    const [twitch]=accounts.twitch,[youtube]=accounts.youtube;
    check(!input.live||accounts.youtube.some(Boolean),'Add a YouTube broadcast link before marking it live. Twitch is verified automatically.');
    p.streams={twitch,youtube,twitchAccounts:accounts.twitch,youtubeAccounts:accounts.youtube,liveUntil:input.live?this.clock()+12*3600000:null};
    this.savePlayer(p); return p;
  }
  sessionWindow(p) {
    if(!p.sessionId)return p.lastSession??null;
    const row=this.db.prepare(`SELECT MAX(MAX(COALESCE(json_extract(body,'$.activityAt'),json_extract(body,'$.observedAt'),json_extract(body,'$.updatedAt'),0),COALESCE(json_extract(body,'$.closedAt'),0))) AS lastActivity FROM attempts WHERE player=? AND json_extract(body,'$.sessionId')=? AND json_extract(body,'$.phase')!='NotRunning' AND json_extract(body,'$.supersededBy') IS NULL`).get(p.id,p.sessionId);
    const lastActivity=Math.max(p.sessionStarted??0,row.lastActivity??0);
    const expired=this.clock()-lastActivity>2*3600000;
    return {id:p.sessionId,startedAt:p.sessionStarted,endedAt:expired?lastActivity:null,reason:expired?'inactive':null};
  }
  session(p, action) {
    check(['start', 'end'].includes(action), 'Use start or end.');
    const a = p.activeAttempt && this.get('attempts', p.activeAttempt);
    check(!a || !['Running', 'Paused'].includes(a.phase) || this.clock() - p.lastSeen > 30000, 'Reset or finish the active attempt before changing sessions.', 409);
    if(p.sessionId) p.lastSession={id:p.sessionId,startedAt:p.sessionStarted,endedAt:this.clock()};
    p.sessionId = action === 'start' ? randomUUID() : null;
    p.sessionStarted = action === 'start' ? this.clock() : null;
    this.savePlayer(p); return p;
  }
  *attemptRows(player,{sessionId,selected}={}) {
    let sql='SELECT body FROM attempts WHERE player=?',args=[player];
    if(sessionId!==undefined){sql+=" AND json_extract(body,'$.sessionId') IS ?";args.push(sessionId);}
    if(selected){sql+=" AND json_extract(body,'$.profile.map')=?";args.push(selected.map);}
    for(const row of this.db.prepare(sql).iterate(...args)){
      const a=decode(row);
      if(a.supersededBy||(selected&&profileKey(a.profile)!==profileKey(selected)))continue;
      yield displayAttempt(a);
    }
  }
  attempts(player) { return this.db.prepare('SELECT body FROM attempts WHERE player=?').all(player).map(decode).filter(a=>!a.supersededBy).map(displayAttempt); }
  ingest(playerId, raw, provider='direct') {
    let s;
    try { s = snapshot(raw); }
    catch (error) {
      // A replayed addon snapshot can contain an old split after its timer was
      // reset. Preserve it privately; never repair its times or ingest it as a run.
      if(provider !== 'direct' || raw?.suppressAlerts !== true || !raw?.addonVersion ||
         !/^Invalid split (time|IGT)/.test(error.message)) throw error;
      snapshot(raw, undefined, true); // All non-temporal validation still applies.
      check(this.get('players',playerId), 'Unknown runner.',404);
      const archiveId='rejected-upload:'+createHash('sha256').update(JSON.stringify([playerId,raw.attemptId,raw.sequence])).digest('hex');
      if(!this.get('metadata',archiveId))this.put('metadata',archiveId,{id:archiveId,kind:'rejected-addon-upload',player:playerId,at:this.clock(),reason:error.message,snapshot:raw});
      return {accepted:false,reason:'invalid-timing-archived'};
    }
    return this.transaction(() => {
      const now = this.clock(), p = this.get('players', playerId);
      check(p, 'Unknown runner.', 404);
      if(provider==='therun'){
        const routed=routeSource(this,p,s,provider);
        if(routed.skip)return {accepted:false,reason:routed.skip};
      }
      const id = `${p.id}:${s.attemptId}`;
      let a = this.get('attempts', id);
      if (!a) requireEnabledMap(s.profile.map);
      if (a && s.sequence <= a.sequence) return { accepted: false, reason: 'duplicate-or-old' };
      if(a?.closed&&p.source?.type==='therun'&&provider==='direct')return {accepted:false,reason:'closed-source-attempt'};
      if (a) {
        check(profileKey(a.profile) === profileKey(s.profile) && a.practice === s.practice, 'An attempt cannot change category or practice mode.', 409);
        check(p.activeAttempt === id && !a.closed, 'Attempt already closed; start a new attempt.', 409);
      }
      if(provider!=='therun'){
        const routed=routeSource(this,p,s,provider);
        if(routed.skip)return {accepted:false,reason:routed.skip};
      }
      const window=this.sessionWindow(p);
      if(window?.endedAt!=null&&p.sessionId) {
        p.lastSession=window;p.sessionId=null;p.sessionStarted=null;
      }
      const old = p.activeAttempt && this.get('attempts', p.activeAttempt);
      if (old && old.id !== id) {
        old.closed = true; old.closedAt=window?.reason==='inactive'||old.phase==='Ended'?(old.activityAt??old.observedAt??old.updatedAt):Math.min(now,s.observedAt);
        if (old.phase !== 'Ended' && old.phase !== 'NotRunning') {
          old.resetObserved = s.phase === 'NotRunning' && (s.resetEvent??true); old.phase = 'Reset';
        }
        this.saveAttempt(old);
      }
      if ((!p.sessionId && s.phase !== 'NotRunning' && (!a || (window?.reason==='inactive'&&['Running','Paused'].includes(s.phase)))) || (p.lastSeen && now - p.lastSeen > 2 * 3600000 && !a && s.phase !== 'NotRunning')) {
        if(p.sessionId) p.lastSession={id:p.sessionId,startedAt:p.sessionStarted,endedAt:p.lastSeen};
        p.sessionId = randomUUID(); p.sessionStarted = now;
      }
      const previousAttempt=a;
      const previousSplits = a?.splits ?? [];
      const baseline = this.list('benchmarks').filter(b => profileKey(b.profile) === profileKey(s.profile)).sort((x,y) => y.createdAt - x.createdAt)[0];
      a = { ...s, id, player: p.id, sessionId: p.sessionId ?? a?.sessionId,
        startedAt: a?.startedAt ?? s.handover?.startedAt ?? now, updatedAt: now,
        activityAt: s.phase==='Ended'&&a?.phase==='Ended'?(a.activityAt??a.observedAt??a.updatedAt):Math.min(now,s.observedAt),
        benchmark: a ? a.benchmark : baseline ?? null, pacePb: a ? a.pacePb : s.phase==='Ended'?null:capturePacePB(this,p,s,id), closed: false,
        handoverSplits:a?.handoverSplits??s.handover?.splits??[],
        notified: a?.notified ?? s.handover?.notified ?? [] };
      delete a.handover;
      // A reset ends the old attempt above, then reports an empty idle state in a new ID.
      if (a.phase === 'NotRunning') a.complete = false;
      check(s.observedAt <= now + 60000, 'Runner clock is ahead of server time.');
      p.profile = s.profile; p.activeAttempt = id; p.lastSeen = provider === 'therun' ? Math.min(now, s.observedAt) : now;
      if(s.addonVersion && provider==='direct' && s.observedAt >= (p.addon?.reportedAt??0)) p.addon={version:s.addonVersion,reportedAt:Math.min(now,s.observedAt)};
      queueAnnouncements(this,p,a,previousAttempt);
      recordActivity(this,p,a,previousAttempt,old);
      queueDiscordReset(this,p,a,old);
      queueDiscordFinish(this,p,a,previousAttempt);
      if(s.records && !s.practice) {
        const recordId=`saved-records:${p.id}:${profileKey(s.profile)}`;
        const previous=this.get('metadata',recordId);
        if(!previous || s.observedAt>=previous.observedAt) this.put('metadata',recordId,{...s.records,id:recordId,kind:'saved-records',player:p.id,profile:s.profile,observedAt:s.observedAt});
      }
      delete a.records;
      // Cancel queued alerts for splits removed by undo; don't retract already delivered pings.
      for (const job of this.list('outbox')) {
        if (job.attempt === id && job.status === 'pending' && !['finish','monitor'].includes(job.type) && !a.splits.some(x => x.index === job.split.index && x.ms === job.split.ms)) {
          job.status = 'cancelled'; this.put('outbox', job.id, job);
        }
      }

      if (!a.practice && p.public && !s.suppressAlerts && now - s.observedAt <= 30000) {
        // Alerts match the split name shown on the site (aliases resolved) or the runner's own split name.
        const resolved = resolveSplits(a.profile, a.splits, { finished: a.phase === 'Ended' && a.complete });
        for (const [i, split] of resolved.entries()) {
          if(a.phase==='Ended' && a.complete && split.index===a.splits.length-1){
            if(!this.list('outbox').some(j=>j.type==='finish'&&j.attempt===a.id))queueUnmatchedSplit(this,p,a,split);
            continue;
          }
          if(!eligibleTime(split.ms))continue;
          if (previousSplits.some(x => x.index === split.index && x.ms === split.ms)) continue;
          if(a.handoverSplits.some(x=>x.index===split.index&&x.ms===split.ms))continue;
          const label = split.displayName ?? split.name;
          for (const sub of this.list('subscriptions')) {
            if (!sub.enabled || (sub.player !== '*' && sub.player !== p.id) || profileKey(sub.profile) !== profileKey(a.profile) || (key(splitName(sub.profile,sub.split)) !== split.name && sub.split !== a.splits[i].name)) continue;
            const wr = wrSplitLookup(this, a.profile, split.name), confirmed = wr.split;
            const ref = confirmed?.ms ?? a.benchmark?.splits[split.name] ?? a.benchmark?.splits[a.splits[i].name];
            const precision = confirmed?.precisionMs ?? 1, actual = (confirmed?.rounding==='floor'?Math.floor:Math.round)(split.ms / precision) * precision;
            const qualifies = sub.mode === 'milestone' || (sub.mode === 'under' && split.ms <= sub.thresholdMs) || (sub.mode === 'wr' && ref != null && actual < ref);
            const dedup = `${sub.id}:${split.index}`;
            if (!qualifies || a.notified.includes(dedup)) continue;
            a.notified.push(dedup);
            const jobId = `${a.id}:${dedup}`;
            const comparison = ref == null ? missingWrSplit(wr) : `${precision === 1000 ? '~' : ''}${time(Math.abs(ref - actual))} ${actual < ref ? 'ahead of' : actual > ref ? 'behind' : 'level with'} WR Split`;
            this.put('outbox', jobId, { id: jobId, attempt: id, player: p.id, subscription: sub.id,
              split, channel: sub.channel, role: sub.role, status: 'pending', tries: 0, nextTry: now, createdAt: now,
              content: `${p.name} | ${profileLabel(a.profile)}\n${label}: ${runTime(split.ms,split.igtMs,a.profile,a.realTime?.splits.find(v=>v.index===split.index)?.ms)}\n${comparison}${!confirmed && a.benchmark ? '\nBenchmark source: ' + a.benchmark.source : ''}` });
          }
          queueUnmatchedSplit(this,p,a,split);
        }
      }
      this.saveAttempt(a); this.savePlayer(p);
      return { accepted: true, sessionId: p.sessionId, attemptId: id };
    });
  }
  view(id) {
    const p = this.get('players', String(id).replace(/^@/, '').toLowerCase());
    check(p, 'Player has not registered.', 404);
    if (!p.public) return { id: p.id, name: p.name, private: true };
    const a = p.activeAttempt ? displayAttempt(this.get('attempts', p.activeAttempt)) : null;
    if(a?.current) {
      const saved=this.savedRecords(p)?.splits.find(s=>(s.originalName??s.name).toLowerCase()===a.current.toLowerCase());
      if(saved?.displayName)a.current=saved.displayName;
    }
    return { ...p, status: !p.lastSeen || this.clock() - p.lastSeen > (activeSource(p) === 'therun' ? 120000 : 30000) ? 'offline' : a?.phase ?? 'NotRunning', attempt: a };
  }
  best(p, split, scope, selectedProfile = p.profile) {
    if (!selectedProfile) return null;
    const candidates=this.attemptRows(p.id,{selected:selectedProfile,...(scope==='alltime'?{}:{sessionId:p.sessionId})});
    const requested=key(split);
    split=splitName(selectedProfile,split);
    const matches=s=>s.name===key(split)||key(s.originalName??s.displayName??s.name)===requested;
    const saved=scope==='alltime'?this.savedRecords(p,selectedProfile)?.splits.find(matches):null;
    let best=null,bestSegmentMs=null;
    const expected=saved?this.savedRecords(p,selectedProfile)?.splits[saved.index-1]?.name:null;
    for(const a of candidates){
      if(!eligibleRun(a)||a.practice)continue;
      for(const s of a.splits){
        if(!matches(s)||!eligibleTime(s.ms))continue;
        if(!best||s.ms<best.ms)best={...s,attemptId:a.id,at:a.updatedAt};
        const previous=a.splits.find(v=>v.index===s.index-1);
        if(saved&&(s.index===0)!==(saved.index===0))continue;
        if(saved&&s.index>0&&previous?.name!==expected)continue;
        const segment=s.index===0?s.ms:previous?s.ms-previous.ms:null;
        if(segment!=null)bestSegmentMs=Math.min(bestSegmentMs??Infinity,segment);
      }
    }
    if(eligibleTime(saved?.bestSplitMs)&&(!best||saved.bestSplitMs<best.ms))best={...saved,ms:saved.bestSplitMs};
    if(saved?.bestSegmentMs!=null&&(eligibleTime(saved.bestSplitMs)||eligibleTime(saved.pbSplitMs)))bestSegmentMs=Math.min(bestSegmentMs??Infinity,saved.bestSegmentMs);
    return best||saved?{...(best??saved),ms:best?.ms??null,displayName:saved?.displayName??best?.displayName??best?.name,bestSegmentMs}:null;
  }

  splitBests(p,scope,selected=p.profile) {
    const savedRows=scope==='alltime'?this.savedRecords(p,selected)?.splits??[]:[];
    const saved=new Map(savedRows.map(s=>[s.name,s])),results=new Map();
    for(const a of this.attemptRows(p.id,{selected,...(scope==='alltime'?{}:{sessionId:p.sessionId})})){
      if(!eligibleRun(a)||a.practice)continue;
      const byIndex=new Map(a.splits.map(s=>[s.index,s]));
      for(const s of a.splits){
        if(!eligibleTime(s.ms))continue;
        const r=results.get(s.name)??{best:null,segment:null},record=saved.get(s.name),previous=byIndex.get(s.index-1);
        if(!r.best||s.ms<r.best.ms)r.best={...s,attemptId:a.id,at:a.updatedAt};
        if(!record||((s.index===0)===(record.index===0)&&(s.index===0||previous?.name===savedRows[record.index-1]?.name))){
          const ms=s.index===0?s.ms:previous?s.ms-previous.ms:null;
          if(ms!=null)r.segment=Math.min(r.segment??Infinity,ms);
        }
        results.set(s.name,r);
      }
    }
    for(const s of savedRows){
      const r=results.get(s.name)??{best:null,segment:null};
      if(eligibleTime(s.bestSplitMs)&&(!r.best||s.bestSplitMs<r.best.ms))r.best={...s,ms:s.bestSplitMs};
      if(s.bestSegmentMs!=null&&(eligibleTime(s.bestSplitMs)||eligibleTime(s.pbSplitMs)))r.segment=Math.min(r.segment??Infinity,s.bestSegmentMs);
      results.set(s.name,r);
    }
    return new Map([...results].map(([name,r])=>{const record=saved.get(name);return [name,{...(r.best??record),ms:r.best?.ms??null,displayName:record?.displayName??r.best?.displayName??r.best?.name,bestSegmentMs:r.segment}];}));
  }
  savedRecords(p,selected=p.profile){const records=selected?this.get('metadata',`saved-records:${p.id}:${profileKey(selected)}`):null;return records?{...records,splits:resolveRecords(selected,records.splits)}:null;}
  sessionStats(p, selected=p.profile) {
    const session=this.sessionWindow(p);
    if(!session) return null;
    const attempts=this.attemptRows(p.id,{sessionId:session.id});
    let attemptCount=0,resets=0,unconfirmedEnds=0;
    const active=p.activeAttempt&&this.get('attempts',p.activeAttempt);
    const status=this.view(p.id).status;
    const current=session.endedAt==null && active?.sessionId===session.id && eligibleRun(active) && ['Running','Paused'].includes(status)?active.profile:null;
    const groups=new Map();
    for(const a of attempts) {
      if(a.phase==='NotRunning'||!eligibleRun(a))continue;
      attemptCount++;if(a.resetObserved===true)resets++;if(a.phase==='Reset'&&a.resetObserved!==true)unconfirmedEnds++;
      const id=profileKey(a.profile);
      if(!groups.has(id)) groups.set(id,{profile:a.profile,label:profileLabel(a.profile),attempts:0,resets:0,finishes:0,fastestMs:null,durationMs:0,furthest:null,splits:new Map()});
      const group=groups.get(id); group.attempts++;
      group.durationMs+=Math.max(0,Math.min(a.closedAt??a.activityAt??a.observedAt??a.updatedAt,session.endedAt??this.clock())-a.startedAt);
      if(a.resetObserved===true)group.resets++;
      if(a.practice)continue;
      if(a.phase==='Ended' && a.complete){group.finishes++;group.fastestMs=Math.min(group.fastestMs??Infinity,a.elapsedMs);}
      for(const split of a.splits.filter(s=>eligibleTime(s.ms))) {
        if(!group.furthest||split.index>group.furthest.index)group.furthest={index:split.index,name:split.displayName??split.name};
        const stats=group.splits.get(split.name)??{name:split.displayName??split.name,count:0,totalMs:0,bestMs:Infinity};
        stats.count++;stats.totalMs+=split.ms;stats.bestMs=Math.min(stats.bestMs,split.ms);group.splits.set(split.name,stats);
      }
    }
    return {...session,active:session.endedAt==null,durationMs:Math.max(0,(session.endedAt??this.clock())-session.startedAt),current,
      attempts:attemptCount,resets,unconfirmedEnds,
      groups:[...groups.values()].map(g=>{const isCurrentProfile=selected&&profileKey(g.profile)===profileKey(selected);return {...g,isCurrentProfile,fastestMs:isCurrentProfile?g.fastestMs:null,furthest:isCurrentProfile?g.furthest:null,splits:isCurrentProfile?[...g.splits.values()].map(({totalMs,...s})=>({...s,averageMs:Math.round(totalMs/s.count)})):[]};})};
  }
  sessionAnswer(p, compact=false, selected=null) {
    const s=this.sessionStats(p,selected??p.profile);
    if(!s)return `${p.name}: No recorded session.`;
    const group=s.groups.find(g=>g.isCurrentProfile);
    const summary=`${p.name} | ${s.active?'Session':'Last session'}: ${duration(s.durationMs)} · ${s.attempts} attempts · ${s.resets} resets`;
    const lines=[summary,...(selected?[`Selected: ${replyProfile(selected)}`]:[]),s.current?`Playing: ${replyProfile(s.current)}`:'No active tracked run',`Fastest finish: ${time(group?.fastestMs)}`];
    const splitRows=group?.splits??[];
    lines.push(...(compact?splitRows.slice(0,1):splitRows).map(v=>`${v.name}: average ${time(v.averageMs)}, best ${time(v.bestMs)}`));
    if(!compact){
      for(const g of s.groups.filter(g=>!g.isCurrentProfile))lines.push(`Previously: ${replyProfile(g.profile)} · ${g.resets} resets · ${duration(g.durationMs)} tracked`);
      if(s.unconfirmedEnds)lines.push(`${s.unconfirmedEnds} unconfirmed endings excluded from resets`);
    }
    return lines.join(' | ');
  }
  answer(input) {
    const q=typeof input==='string'?parseCommand(input,undefined,this.list('players').map(p=>p.id)):input;
    const reply=this.answerCore(q);
    if(!q?.player||q.error||!['current','best','splits','pace','session'].includes(q.command))return reply;
    try {
      const p=this.view(q.player);if(p.private)return reply;
      const selected=q.profile?profile(q.profile):p.profile;
      if(q.profile&&['current','pace'].includes(q.command)&&profileKey(selected)!==profileKey(p.profile))return reply;
      let rows=[];
      if(q.command==='best'){const b=this.best(p,q.split,q.scope,selected);if(b)rows=[b];}
      else if(q.command==='splits'&&q.scope==='alltime')rows=this.savedRecords(p,selected)?.splits??[];
      else if(q.command==='session'||(q.command==='splits'&&q.scopeExplicit)){
        const sessionId=this.sessionWindow(p)?.id;
        if(sessionId)for(const a of this.attemptRows(p.id,{sessionId,selected}))if(a.splits.some(r=>eligibleTime(r.ms)&&r.needsAlias))return 'Split not recognized. Set its alias in LiveSplit → Zombies Tracker → Split aliases. | '+reply;
      }
      else if(p.status!=='offline')rows=q.command==='pace'?p.attempt?.splits.slice(-1)??[]:p.attempt?.splits??[];
      return rows.filter(r=>eligibleTime(r.ms??r.pbSplitMs??r.bestSplitMs)).some(r=>r.needsAlias)?'Split not recognized. Set its alias in LiveSplit → Zombies Tracker → Split aliases. | '+reply:reply;
    } catch {return reply;}
  }
  answerCore(input) {
    const q = typeof input === 'string' ? parseCommand(input,undefined,this.list('players').map(p=>p.id)) : input;
    if (!q) return null;
    if (q.command === 'help') return 'Commands: !current · !pb map · !wr map [category] · !best split session/alltime · !splits [alltime] · !pace · !session · !sessionpb. In linked chats, omit @name for that runner; add name or @name for anyone else. On the site, include a runner name. Add a map and optional category to select saved stats; otherwise the detected profile is used. Map PB/WR defaults to Mega Gums for BO3.';
    try {
      if(q.error)return q.error;
      if(q.command!=='wr'&&!q.player)return 'This chat is not linked to a runner. Add @runner to your command, or connect your channel on the Chatbot page.';
      if(q.command==='wr') {
        if(q.error) return q.error;
        const owner=!q.profile&&q.player?this.view(q.player):null;
        if(owner?.private)return `${owner.name} isn't sharing tracking data.`;
        const selected=profile(q.profile??owner?.profile);
        requireEnabledMap(selected.map);
        const wr=this.get('metadata',`zwr:${profileKey(selected)}`);
        return `${replyProfile(selected)} | ${wr?.ms!=null?`SOLO WR: ${time(wr.ms)} ${timingLabel(selected)} — ${wr.holder} | ${wr.publicationDate?'Published':wr.dateSource==='zwr-accepted'?'Accepted':'Achieved'}: ${achievedDate(wr.publicationDate??wr.achievedDate)}`:'Solo WR unavailable for this category.'}`;
      }
      const p = this.view(q.player);
      if (p.private) return `${p.name} isn't sharing tracking data.`;
      const selected=q.profile?profile(q.profile):p.profile;
      if(q.profile)requireEnabledMap(selected.map);
      const matches=!selected||!p.profile||profileKey(selected)===profileKey(p.profile);
      if(!matches&&['current','pace'].includes(q.command))return `${p.name} | ${replyProfile(selected)} | No current run for this map and category. Playing: ${replyProfile(p.profile)}`;
      const a = matches?p.attempt:null, label = replyProfile(selected);
      const last = a?.splits.filter(s=>eligibleTime(s.ms)).at(-1);
      if(a&&!eligibleRun(a)&&['current','pace'].includes(q.command)&&p.status!=='offline'&&a.phase!=='NotRunning')return `${p.name} | ${label} | Waiting for the run to reach 5 seconds.`;
      if (q.command === 'current') {
        if (p.status === 'offline') return `${p.name}'s tracker is offline.${p.lastSeen?' Last connected '+lastSeen(p.lastSeen,this.clock())+'.':''}${activeSource(p)==='therun'?' No recent therun.gg update; playing status unknown.':''}`;
        if (!a || a.phase === 'NotRunning') return `${p.name} is connected and waiting to start a run.`;
        return `${p.name} | ${label} | ${a.phase==='Ended'?'Finished':a.phase==='Paused'?'Paused':activeSource(p)==='therun'?'Last reported timer':'Running'}: ${runTime(a.elapsedMs,a.igtMs,a.profile,a.realTime?.elapsedMs)}${last?' | Last split: '+(last.displayName??last.name)+' — '+runTime(last.ms,last.igtMs,a.profile,a.realTime?.splits.find(v=>v.index===last.index)?.ms):''}${a.current&&a.phase!=='Ended'?' | Next: '+a.current:''} | Resets: ${this.sessionStats(p)?.groups.find(g=>g.isCurrentProfile)?.resets??0}${a.practice?' | Practice attempt':''}`;
      }
      if (q.command === 'best') {
        check(q.split, 'Specify a split, e.g. !best @player bow session.');
        const selected = q.profile ? profile(q.profile) : p.profile;
        const b = this.best(p, q.split, q.scope, selected);
        return `${p.name} | ${selected ? replyProfile(selected) : label} | ${q.scope === 'alltime' ? 'All-time' : 'Session'} best ${b?.displayName??clean(q.split)}: ${b?.ms!=null ? time(b.ms) : 'unavailable'} (${time(b?.bestSegmentMs)} segment) ${timingLabel(selected??p.profile)}`;
      }
      if(q.command==='splits'&&q.scope==='alltime') {
        const rows=[...this.splitBests(p,'alltime',selected).values()];
        return p.name+' | '+label+' | All-time bests (split/segment): '+(rows.map(b=>(b.displayName??b.name)+' — '+time(b.ms)+' ('+time(b.bestSegmentMs)+')').join(' · ')||'unavailable');
      }
      if(q.command==='splits'&&q.scope==='session'&&(q.scopeExplicit||q.profile)) {
        const group=this.sessionStats(p,selected)?.groups.find(g=>g.isCurrentProfile),bests=this.splitBests(p,'session',selected);
        return `${p.name} | ${label} | Session bests (split/segment): `+(group?.splits.map(s=>{const b=bests.get(key(splitName(selected,s.name)));return `${b?.displayName??s.name} — ${time(b?.ms)} (${time(b?.bestSegmentMs)})`;}).join(' · ')||'unavailable');
      }
      if(q.command==='splits'&&!matches)return `${p.name} | ${label} | No current run for this map and category. Use !splits ${p.id} ${selected.map} alltime for saved bests.`;
      if (q.command === 'splits') return `${p.name} | ${label} | Current run: ${a?.splits.some(s=>eligibleTime(s.ms)) ? a.splits.filter(s=>eligibleTime(s.ms)).map(s => (s.displayName??s.name) + ' — ' + runTime(s.ms,s.igtMs,a.profile,a.realTime?.splits.find(v=>v.index===s.index)?.ms)).join(' · ') : 'No splits recorded.'}${a && !a.complete ? ' Partial history.' : ''}`;
      if (q.command === 'pace') return paceAnswer(this,p);
      if (q.command === 'session') {
        return this.sessionAnswer(p,false,q.profile?selected:null);
      }
      if(q.command==='sessionpb') {
        const group=this.sessionStats(p,selected)?.groups.find(g=>g.isCurrentProfile);
        return `${p.name} | ${label} | Session PB: ${time(group?.fastestMs)} ${timingLabel(selected)}`;
      }
      if (q.command === 'pb') {
        const selected=q.profile?profile(q.profile):p.profile;
        if(q.profile)requireEnabledMap(selected.map);
        if(!selected)return `${p.name}: PB unavailable; no run profile selected. Use !pb @${p.id} DE.`;
        let best=null;for(const a of this.attemptRows(p.id,{selected}))if(eligibleRun(a)&&a.phase==='Ended'&&a.complete&&!a.practice&&(!best||a.elapsedMs<best.elapsedMs))best=a;
        const loaded=this.savedRecords(p,selected),imported=this.get('metadata','folder-pb:'+p.id+':'+profileKey(selected));
        const savedRecords=imported&&(!eligibleTime(loaded?.pbMs)||imported.pbMs<loaded.pbMs)?imported:loaded,saved=eligibleTime(savedRecords?.pbMs)?savedRecords.pbMs:null;
        const fromSaved=saved!=null && (!best || saved<=best.elapsedMs);
        return `${p.name} | ${replyProfile(selected)} | PB: ${fromSaved?runTime(saved,savedRecords.pbIgtMs,selected,savedRecords.pbRealTimeMs):best?runTime(best.elapsedMs,best.igtMs,best.profile,best.realTime?.elapsedMs):'unavailable'}`;
      }
      return 'Unknown command.';
    } catch (error) { if (error.status) return error.message; throw error; }
  }
  benchmark(input) {
    const p = profile(input.profile), splits = {};
    check(input.splits && typeof input.splits === 'object' && !Array.isArray(input.splits), 'Split times required.');
    for (const [name, ms] of Object.entries(input.splits)) { check(Number.isSafeInteger(ms) && ms >= 0 && ms <= 604800000, 'Invalid benchmark time.'); splits[key(name)] = ms; }
    check(Object.keys(splits).length > 0 && Object.keys(splits).length <= 500, 'Supply 1–500 splits.');
    let source; try { source = new URL(input.source); } catch { check(false, 'Benchmark source URL required.'); }
    check(source.protocol === 'https:' && !source.username && !source.password, 'Use an HTTPS source URL.');
    const b = { id: randomUUID(), profile: p, splits, source: source.href, holder: clean(input.holder), verifiedDate: clean(input.verifiedDate), createdAt: this.clock() };
    this.put('benchmarks', b.id, b); return b;
  }
  subscribe(input) {
    check(/^\d{5,25}$/.test(input.guild) && /^\d{5,25}$/.test(input.channel), 'Discord guild and channel IDs required.');
    check(!input.role || /^\d{5,25}$/.test(input.role), 'Invalid role ID.');
    check(input.player === '*' || /^[a-z0-9_]{3,30}$/.test(input.player), 'Invalid player.');
    check(['wr', 'under', 'milestone'].includes(input.mode), 'Choose wr, under, or milestone.');
    if (input.mode === 'under') check(Number.isSafeInteger(input.thresholdMs) && input.thresholdMs >= 0, 'Threshold in milliseconds required.');
    const selected = profile(input.profile);
    const sub = { id: randomUUID(), profile: selected, guild: input.guild, channel: input.channel,
      role: input.role || null, player: input.player, split: key(splitName(selected, input.split)), mode: input.mode,
      thresholdMs: input.thresholdMs ?? null, enabled: true };
    this.put('subscriptions', sub.id, sub); return sub;
  }
  removePlayer(p) {
    this.transaction(() => {
      this.db.prepare('DELETE FROM attempts WHERE player=?').run(p.id);
      for (const job of this.list('outbox')) if (job.player === p.id) this.db.prepare('DELETE FROM outbox WHERE id=?').run(job.id);
      for (const sub of this.list('subscriptions')) if (sub.player === p.id) this.db.prepare('DELETE FROM subscriptions WHERE id=?').run(sub.id);
      this.db.prepare('DELETE FROM players WHERE id=?').run(p.id);
      for(const row of this.list('metadata'))if(['folder-pb','saved-records','chat-announcement','browser-session','discord-recovery','discord-session'].includes(row.kind)&&row.player===p.id)this.db.prepare('DELETE FROM metadata WHERE id=?').run(row.id);
    });
  }
}
