import {backfillStorePreview} from '../backend/backfill-store-preview';
import {closeDb} from '../backend/db';
try{console.log(JSON.stringify(await backfillStorePreview(process.argv[2]??'',{render:!process.argv.includes('--html-only')})));}finally{await closeDb();}
