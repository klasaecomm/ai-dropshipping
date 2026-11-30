import {renameCampaigns} from '../backend/meta-rename';
import {closeDb} from '../backend/db';
// Nazwy istniejących kampanii aplikacji wg DNA kreacji (docs/kampanie-nazewnictwo.md). Bez --apply — podgląd (same odczyty).
//   node dist/tools/rename-campaigns.js [--launch=<meta_launches.id>] [--apply] [--gap-ms=2000]
const arg=(name:string)=>process.argv.find(v=>v.startsWith(`--${name}=`))?.slice(name.length+3);
const gap=arg('gap-ms');
try{console.log(JSON.stringify(await renameCampaigns({apply:process.argv.includes('--apply'),launchId:arg('launch'),gapMs:gap==null?undefined:Number(gap)}),null,2));}finally{await closeDb();}
