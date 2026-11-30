import { revalidateBrandResults } from '../backend/revalidate-brand-result';
import { closeDb } from '../backend/db';
try{console.log(JSON.stringify(await revalidateBrandResults(process.argv[2]??'',process.argv.includes('--apply'))));}finally{await closeDb();}
