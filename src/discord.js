import {queueMonitor,deliverMonitor} from './discord-monitor.js';
import {eligibleTime} from './minimum-run.js';
import {bo4Splits} from './bo4-splits.js';
import {bo2Splits} from './bo2-splits.js';
import {verifiedLiveStreams} from './streams.js';
import { createPublicKey, verify, createHash } from 'node:crypto';
import { check, milliseconds, ENABLED_MAPS, CATEGORIES, IW_CATEGORIES, BO2_CATEGORIES, categoriesForMap, profile, profileKey, profileLabel } from './domain.js';
import { SPLIT_RULES, splitName } from './split-rules.js';

export function verifyDiscord(publicKey, timestamp, signature, raw, now = Date.now()) {
  if (!/^[a-f0-9]{64}$/i.test(publicKey ?? '') || !/^\d+$/.test(timestamp ?? '') || !/^[a-f0-9]{128}$/i.test(signature ?? '') || Math.abs(now/1000 - Number(timestamp)) > 300) return false;
  try {
    const key = createPublicKey({ key: Buffer.from('302a300506032b6570032100' + publicKey, 'hex'), format: 'der', type: 'spki' });
    return verify(null, Buffer.concat([Buffer.from(timestamp), raw]), key, Buffer.from(signature, 'hex'));
  } catch { return false; }
}
const stringOption = (name, description, required = true) => ({ name, description, type: 3, required });
export const discordCommands = [
  ...['current', 'splits', 'pace', 'session', 'pb'].map(name => ({ name, description: `Show a runner's ${name}`, options: [stringOption('player', 'Registered tracker username')] })),
  { name: 'best', description: 'Session or all-time recorded split best', options: [stringOption('player', 'Registered tracker username'), stringOption('split', 'Milestone name, e.g. bow'), { ...stringOption('scope', 'Record scope', false), choices: [{name:'Session',value:'session'}, {name:'All-time recorded',value:'alltime'}] }] },
  { name: 'track-alert', description: 'Post in this channel (and optionally ping a role) when a runner reaches a split', default_member_permissions: '32', dm_permission: false,
    options: [stringOption('player','Registered tracker username, or * for every public runner'), stringOption('split','Split name, e.g. Boss Enter'),
      {name:'role',description:'Role to ping',type:8,required:false},
      { ...stringOption('mode','When to notify (default: every time the split is reached)',false), choices:[{name:'Every time the split is reached',value:'milestone'},{name:'At or under a time',value:'under'},{name:'Ahead of WR split',value:'wr'}] },
      stringOption('threshold','Required for under: e.g. 7:35',false),
      { ...stringOption('map','Map (default: the runner’s current map)',false), autocomplete:true },
      { ...stringOption('category','Category (default: the runner’s current category, or Mega Gums)',false), choices:[...CATEGORIES,...IW_CATEGORIES,...BO2_CATEGORIES,'Classics','All Elixirs','Richtofen','Maxis','Standard'].map(c=>({name:c,value:c})) }] },
  { name: 'track-alerts', description: 'List this server’s alert subscription IDs', default_member_permissions: '32', dm_permission: false },
  { name: 'track-unalert', description: 'Remove an alert', default_member_permissions: '32', dm_permission: false, options:[stringOption('id','Subscription ID from /track-alerts')] }
];
export function discordInteraction(store, interaction) {
  if (interaction.type === 1) return { type: 1 };
  if(interaction.type===4){
    const focused=(interaction.data?.options??[]).find(o=>o.focused);
    if(interaction.data?.name!=='track-alert'||focused?.name!=='map')return {type:8,data:{choices:[]}};
    const query=String(focused.value??'').toLowerCase();
    return {type:8,data:{choices:ENABLED_MAPS.filter(m=>(m.id+' '+m.name).toLowerCase().includes(query)).slice(0,25).map(m=>({name:m.game.toUpperCase()+' · '+m.name,value:m.id}))}};
  }
  if (interaction.type !== 2) return { type: 4, data: { content: 'Unsupported interaction.', flags: 64 } };
  const options = Object.fromEntries((interaction.data.options ?? []).map(o => [o.name,o.value]));
  let content;
  try {
    const name = interaction.data.name;
    if (name.startsWith('track-')) {
      const permissions = BigInt(interaction.member?.permissions ?? '0');
      check(interaction.guild_id && ((permissions & 32n) !== 0n || (permissions & 8n) !== 0n), 'Manage Server permission required.', 403);
      if (name === 'track-alert') {
        const anyone = options.player === '*', player = anyone ? null : store.view(options.player);
        check(anyone || !player.private, 'That runner is not sharing tracking data.');
        const map = options.map ?? player?.profile?.map;
        check(map, anyone ? 'Choose a map for an alert covering every runner.' : 'Choose a map, or have the runner connect LiveSplit once first.');
        const category = options.category ?? (categoriesForMap(map).includes('Bank Richtofen') ? 'Bank Richtofen' : player?.profile?.map === map ? player.profile.category : categoriesForMap(map).includes('Mega Gums') ? 'Mega Gums' : categoriesForMap(map)[0]);
        const selected = profile({ map, category }), mode = options.mode ?? 'milestone';
        check(mode !== 'under' || options.threshold, 'Add a threshold for an under alert, e.g. 7:35.');
        const sub = store.subscribe({ split:options.split, role:options.role, mode, player:anyone ? '*' : player.id, guild:interaction.guild_id, channel:interaction.channel_id, profile:selected, thresholdMs: options.threshold ? milliseconds(options.threshold) : null });
        const rules = selected.map.startsWith('bo4-')?bo4Splits(selected):selected.map.startsWith('bo2-')?bo2Splits(selected):SPLIT_RULES[selected.map] ?? [], label = splitName(selected, options.split);
        content = `Alert created (${sub.id}): ${anyone ? 'any public runner' : player.name} / ${label} / ${profileLabel(selected)}${sub.role ? ` / pings <@&${sub.role}>` : ''}.`
          + (rules.length && !rules.some(r => r.name === label) ? `\nNote: "${label}" is not a standard split for this map, so it only matches a LiveSplit split with exactly that name. Standard: ${rules.map(r => r.name).join(', ')}.` : '')
          + (sub.role ? '\nThe bot needs Send Messages here, and the role must be mentionable (or the bot needs Mention All Roles).' : '');
      } else if (name === 'track-alerts') {
        content = store.list('subscriptions').filter(s => s.guild === interaction.guild_id).map(s => `${s.id}: ${s.player === '*' ? 'any runner' : s.player} / ${splitName(s.profile,s.split)} / ${s.mode} / ${profileLabel(s.profile)} / <#${s.channel}>${s.role ? ` / <@&${s.role}>` : ''}`).join('\n') || 'No alerts configured.';
      } else {
        const sub = store.get('subscriptions', options.id); check(sub?.guild === interaction.guild_id, 'Alert not found.', 404);
        store.db.prepare('DELETE FROM subscriptions WHERE id=?').run(sub.id); content = 'Alert removed.';
      }
    } else content = store.answer({ command:name, ...options, scope:options.scope ?? 'session' });
  } catch (error) { if (!error.status) throw error; content = error.message; }
  return { type:4, data:{ content:String(content ?? 'Unknown command.').slice(0,1900), allowed_mentions:{parse:[]}, ...(interaction.data.name.startsWith('track-') ? {flags:64} : {}) } };
}
export async function deliverAlerts(store, token, fetcher = fetch) {
  if (!token) return;
  const now = store.clock();
  for (const job of store.list('outbox').filter(j => j.type !== 'monitor' && j.status === 'pending' && j.nextTry <= now && (!j.record || now-j.createdAt>=30000)).slice(0,10)) {
    const p = store.get('players',job.player), sub = store.get('subscriptions',job.subscription);
    const resetAttempt=job.type==='reset'?store.get('attempts',job.attempt):null;
    const finishAttempt=job.type==='finish'?store.get('attempts',job.attempt):null;
    const finishSubs=job.type==='finish'?(job.subscriptions??[job.subscription]).map(id=>store.get('subscriptions',id)).filter(s=>s?.enabled&&s.channel===job.channel&&(s.player==='*'||s.player===p?.id)&&(job.record||profileKey(s.profile)===profileKey(finishAttempt?.profile??{}))):[];
    const roles=job.type==='finish'?[...new Set(finishSubs.filter(s=>!job.record||s.profile.map===finishAttempt?.profile?.map).map(s=>s.role).filter(Boolean))]:job.role?[job.role]:[];
    const validAttempt=job.type==='finish'?finishAttempt?.phase==='Ended'&&finishAttempt.complete&&!finishAttempt.practice&&(!job.record||(!finishAttempt.closed&&!finishAttempt.suppressAlerts&&p?.activeAttempt===job.attempt&&finishAttempt.elapsedMs===job.split.ms)):job.type==='reset'?resetAttempt?.resetObserved===true:p?.activeAttempt===job.attempt;
    if (!eligibleTime(job.split?.ms) || !p?.public || !(job.type==='finish'?finishSubs.length:sub?.enabled) || !validAttempt || (!['reset','finish'].includes(job.type) && now - job.createdAt > 120000)) { job.status='cancelled'; store.put('outbox',job.id,job); continue; }
    const live=verifiedLiveStreams(store,p,now)[0];
    const streamLine=job.type==='reset'?'':live?'\nWatch live: '+live.url:'\nCurrently Offline';
    const nonce = BigInt('0x' + createHash('sha256').update(job.id).digest('hex').slice(0,15)).toString();
    try {
      let emoji='';
      if(job.type==='reset'){
        const cacheId=`discord-emoji:${sub.guild}`;
        let cache=store.get('metadata',cacheId);
        if(!cache||now-cache.at>3600000){
          cache={at:now,emojis:[]};
          try{
            const r=await fetcher(`https://discord.com/api/v10/guilds/${sub.guild}/emojis`,{headers:{Authorization:`Bot ${token}`},signal:AbortSignal.timeout(3000)});
            if(r.ok){const rows=await r.json();cache.emojis=Array.isArray(rows)?rows.filter(e=>/^\d+$/.test(e.id)&&/^\w+$/.test(e.name)&&e.available!==false&&!(e.roles?.length)).map(e=>`<${e.animated?'a':''}:${e.name}:${e.id}>`):[];}
          }catch{}
          store.put('metadata',cacheId,cache);
        }
        if(cache.emojis.length)emoji=' '+cache.emojis[Math.floor(Math.random()*cache.emojis.length)];
      }
      const response = await fetcher(`https://discord.com/api/v10/channels/${job.channel}/messages`, { method:'POST', headers:{Authorization:`Bot ${token}`,'Content-Type':'application/json'},
        body:JSON.stringify({content:`${roles.length ? roles.map(role=>'<@&'+role+'>').join(' ')+'\n' : ''}${job.content}`.slice(0,1900-streamLine.length-emoji.length)+streamLine+emoji, allowed_mentions:{parse:[],roles,...(job.type==='reset'?{replied_user:false}:{})}, ...(job.type==='reset'?{message_reference:{message_id:job.replyTo,channel_id:job.channel,fail_if_not_exists:true}}:{}), nonce, enforce_nonce:true}), signal:AbortSignal.timeout(8000) });
      if (response.ok) {
        // Persist the exact Discord message so reset follow-ups reply to the
        // correct run in its original channel, including after a restart.
        try { const message=await response.json(); if(/^\d+$/.test(message.id??''))job.messageId=message.id; } catch {}
        job.status='sent';
        queueMonitor(store,{id:job.id,player:job.player,attempt:job.attempt,source:{channel:job.channel,messageId:job.messageId},content:`[Alert copy · channel ${job.channel}]\n${roles.length?roles.map(r=>'<@&'+r+'>').join(' ')+'\n':''}${job.content}${streamLine}${emoji}`});
      }
      else if (response.status === 429) {
        const data = await response.json(); job.nextTry = now + Math.max(1000, Number(data.retry_after ?? 5)*1000);
        store.put('outbox',job.id,job); break;
      } else if (response.status >= 400 && response.status < 500) { job.status='failed'; job.error=`Discord HTTP ${response.status}`; }
      else throw new Error('Discord unavailable');
    } catch { job.tries++; job.nextTry=now+Math.min(60000,1000*2**job.tries); if(job.tries>=6) job.status='failed'; }
    store.put('outbox',job.id,job);
  }
  await deliverMonitor(store,token,fetcher);
}
