import {recoverSavedFinal} from '../backend/search/recover-final';
import {closeDb} from '../backend/db';
const [sessionId,modelCallId]=process.argv.slice(2);
if(!sessionId || !modelCallId)throw Error('Usage: recover-saved-search SESSION_ID COMPLETED_MODEL_CALL_ID');
try{console.log(JSON.stringify(await recoverSavedFinal(sessionId,modelCallId)));}finally{await closeDb();}
