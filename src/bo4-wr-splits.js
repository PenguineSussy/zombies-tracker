import {readFileSync} from 'node:fs';
import {profile,milliseconds} from './domain.js';
const data=JSON.parse(readFileSync(new URL('./bo4-wr-splits.json',import.meta.url),'utf8'));
export const BO4_WR_SPLITS=data.records.map(r=>({profile:profile({map:r.map,category:r.category}),recordId:r.recordId,holder:r.holder,listedMs:r.listedMs,splits:r.splits.map(s=>({name:s.name,ms:milliseconds(s.time),precisionMs:1000}))}));
