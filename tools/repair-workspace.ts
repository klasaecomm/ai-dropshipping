import {z} from 'zod';
import {repairWorkspace} from '../backend/repair-workspace';
import {closeDb} from '../backend/db';

const productId=z.string().uuid().parse(process.argv.find(value=>value.startsWith('--product='))?.slice('--product='.length));
try{console.log(JSON.stringify(await repairWorkspace(productId,process.argv.includes('--apply')),null,2));}finally{await closeDb();}
