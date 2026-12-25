import {ENABLED_MAPS,categoriesForMap,profileKey,milliseconds} from './domain.js';
import {readFileSync} from 'node:fs';

export function zwrUrl(map) {
  if(map.startsWith('bo4-'))return `https://zwr.gg/leaderboards/bo4/ee-speedrun/${map.slice(4)}`;
  if(map==='iw-mephistopheles-super')return 'https://zwr.gg/leaderboards/iw/Super-ee-speedrun/mephistopheles/';
  if(map.startsWith('iw-'))return `https://zwr.gg/leaderboards/iw/ee-speedrun/${map.slice(3)}/`;
  if(map==='bo2-victis-super')return 'https://zwr.gg/leaderboards/bo2/Super-ee-speedrun/bo2-super-ee/';
  if(map.startsWith('bo2-'))return `https://zwr.gg/leaderboards/bo2/ee-speedrun/${map.slice(4)}/`;
  return map==='super-easter-egg'?'https://zwr.gg/leaderboards/bo3/Super-ee-speedrun/bo3-super-ee/':`https://zwr.gg/leaderboards/bo3/ee-speedrun/${map}/`;
}
const categories={'Richtofen':'richtofen','Maxis':'maxis','Fate':'fate-cards','FF':'all-cards','DC Fate':'dc-fate-cards','DC FF':'dc-all-cards','Mega Gums':'all-gobblegum','Classic Gums':'classic-gobblegum','No Gums':'no-gobblegum','Any%':'any-gobblegum','Bank Richtofen':'richtofen','No Bank Richtofen':'richtofen-nobank','Bank Maxis':'maxis','No Bank Maxis':'maxis-nobank'};
const text=s=>s.replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').replace(/&#39;|&apos;/g,"'").replace(/&quot;/g,'"').replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).trim();
// Site-owner selection, scoped to this Solo map/category only.
function excludedRecord(record) {
  return record.profile.map==='der-eisendrache' && record.profile.category==='Mega Gums'
    && record.profile.players===1 && record.holder.toLowerCase()==='seqn';
}
function recordDate(value) {
  const match=String(value??'').match(/^(\d{1,2})(?:st|nd|rd|th)?,?\s+([A-Za-z]+)\s+(\d{4})$/);
  if(!match)return null;
  const month=['January','February','March','April','May','June','July','August','September','October','November','December'].findIndex(m=>m.toLowerCase()===match[2].toLowerCase())+1;
  if(!month)return null;
  const iso=match[3]+'-'+String(month).padStart(2,'0')+'-'+match[1].padStart(2,'0');
  const date=new Date(iso+'T00:00:00Z');
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===iso?iso:null;
}
// Exact board IDs keep co-op, reversed Super and other gum categories separate.
export function parseZwr(html,map,checkedAt=Date.now()) {
  const records=[];
  for(const category of categoriesForMap(map)) {
    const gum=map==='super-easter-egg'&&category==='Any%'?'any-gums':categories[category];
    const board=map==='bo2-victis-super'?`bo2-bo2-super-ee-Super-ee-speedrun-${gum}-1-board`:map==='iw-mephistopheles-super'?`iw-mephistopheles-Super-ee-speedrun-${gum}-1-board`:map.startsWith('iw-')?`iw-${map.slice(3)}-ee-speedrun-${gum}-1-board`:map.startsWith('bo2-')?`bo2-${map.slice(4)}-ee-speedrun${category==='Standard'?'-ALL':'-'+gum}-1-board`:map==='super-easter-egg'?`bo3-bo3-super-ee-Super-ee-speedrun-${gum}-1-board`:`bo3-${map}-ee-speedrun-${gum}-1-board`;
    const start=html.indexOf(`data-json="${board}"`);
    if(start<0)continue;
    const rest=html.slice(start);const end=rest.slice(1).search(/<div class="Board\b|<div class="SubBoard\b/);
    const section=end<0?rest:rest.slice(0,end+1);
    const row=[...section.matchAll(/<div class="Row(?: [^"]*)?"[^>]*>([\s\S]*?)(?=<div class="Row\b|$)/g)]
      .map(m=>m[1]).find(value=>!excludedRecord({profile:{map,category,players:1},holder:text(value.match(/<div class="Name">([\s\S]*?)<\/div>/)?.[1]??'')}));
    if(!row || !/<div class="Rank">\s*\d+\s*<\/div>/.test(row))continue;
    const holder=text(row.match(/<div class="Name">([\s\S]*?)<\/div>/)?.[1]??'');
    const clock=text(row.match(/<a\b[^>]*class="Achieved"[^>]*>([\s\S]*?)<\/a>/)?.[1]??'');
    if(!holder||holder.length>100||!/^\d+(?::\d{2}){1,2}(?:\.\d+)?$/.test(clock))continue;
    const ms=milliseconds(clock);if(ms<=0||ms>604800000)continue;
    // ZWR's 'achieved' field is a duration; 'added' is the approved date fallback.
    // Match the exact board, holder and time before attaching any date.
    let details;
    try {
      const json=[...html.matchAll(/<script\b[^>]*type="application\/json"[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/script>/g)].find(m=>m[1]===board);
      details=json&&JSON.parse(json[2])['1']?.find(r=>Number(r.players)===1&&r.player1?.name===holder&&milliseconds(r.achieved)===ms);
    } catch { /* Missing or malformed metadata must not create a date. */ }
    const achievedDate=recordDate(details?.added);
    const profile={map,category,players:1,timing:/^(bo2|iw)-/.test(map)?'GameTime':'RealTime'};
    records.push({id:`zwr:${profileKey(profile)}`,kind:'zwr',profile,ms,holder,source:zwrUrl(map),checkedAt,achievedDate,dateSource:achievedDate?'zwr-added':null,recordId:details?.id??null});
  }
  return records;
}
export function startZwr(store,fetcher=fetch,log=console.log) {
  // Dated public-page snapshot also supports hosts blocked by ZWR's edge protection.
  // Never advance checkedAt unless an actual source fetch succeeds.
  const baseline=JSON.parse(readFileSync(new URL('./zwr-baseline.json',import.meta.url),'utf8'));
  for(const record of baseline) {
    const current=store.get('metadata',record.id);
    if(!current || excludedRecord(current) || record.checkedAt>current.checkedAt)store.put('metadata',record.id,record);
    else if(!current.achievedDate&&record.achievedDate&&current.ms===record.ms&&current.holder===record.holder)
      store.put('metadata',record.id,{...current,achievedDate:record.achievedDate,dateSource:record.dateSource,recordId:record.recordId});
  }
  let stopped=false,busy=false;const abort=new AbortController();
  async function refresh(){
    if(busy||stopped)return;busy=true;
    try{for(const {id:map}of ENABLED_MAPS){
      if(stopped)break;
      if(map.startsWith('bo4-'))continue; // Verified bundled snapshot; new ZWR format requires explicit refresh.
      const cached=store.list('metadata').filter(r=>r.kind==='zwr'&&r.profile.map===map);
      if(cached.length===categoriesForMap(map).length&&cached.every(r=>store.clock()-r.checkedAt<21600000))continue;
      try{
        const r=await fetcher(zwrUrl(map),{signal:AbortSignal.any([abort.signal,AbortSignal.timeout(15000)])});
        if(!r.ok)throw new Error(`HTTP ${r.status}`);
        let html='';for await(const chunk of r.body){html+=Buffer.from(chunk).toString('utf8');if(html.length>8000000)throw new Error('Page too large');}
        const records=parseZwr(html,map,store.clock());
        if(!records.length)throw new Error('No matching Solo records found');
        if(!stopped)for(const record of records)store.put('metadata',record.id,record);
      }catch(e){if(!stopped)log(`ZWR ${map}: ${e.message}; retaining last checked cache.`);}
    }}finally{busy=false;}
  }
  void refresh();const timer=setInterval(refresh,21600000);timer.unref?.();
  return ()=>{stopped=true;clearInterval(timer);abort.abort();};
}
