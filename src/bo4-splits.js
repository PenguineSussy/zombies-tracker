import {readFileSync} from 'node:fs';
const data=JSON.parse(readFileSync(new URL('./bo4-wr-splits.json',import.meta.url),'utf8'));
export function bo4Splits({map,category}={}){return [...new Set(data.records.filter(r=>r.map===map&&(!category||r.category===category)).flatMap(r=>r.splits.map(s=>s.name)))].map(name=>({name,aliases:[name.toLowerCase()],min:0,max:Infinity,from:{}}));}
