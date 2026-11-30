import {z} from 'zod';
import {baza} from './db';
import {json} from './commerce-stripe';
// Anonimowa diagnostyka przeglądarki sklepu (widok, start płatności, błąd skryptu) → store_logs. Tylko lista dozwolonych pól:
// nigdy adresy stron, treść błędu, pola formularza ani dane płatności. Nie zmienia zamówienia ani płatności.
export const clientEvent=z.object({
 store_id:z.string().uuid(),session_id:z.string().uuid(),attempt_id:z.string().uuid().optional(),order_id:z.string().uuid().optional(),
 event:z.enum(['page_view','checkout_start','checkout_response','checkout_error','redirect_attempt','page_hide','page_return','cancel_return','success_return','js_error','promise_error','resource_error']),
 page:z.enum(['shop','cancel','thanks']),elapsed_ms:z.number().int().min(0).max(3600000).optional(),status:z.number().int().min(0).max(599).optional(),quantity:z.number().int().min(1).max(100).optional(),
 error_type:z.enum(['Error','TypeError','ReferenceError','SyntaxError','RangeError','AbortError','unknown','http','invalid_response','timeout','network','pixel']).optional(),
 resource:z.enum(['script','style','image','video','other']).optional(),script:z.enum(['inline','same_origin','external','unknown']).optional(),
 line:z.number().int().min(0).max(100000).optional(),column:z.number().int().min(0).max(1000000).optional(),width:z.number().int().min(0).max(20000).optional(),height:z.number().int().min(0).max(20000).optional(),
 online:z.boolean().optional(),persisted:z.boolean().optional(),storage:z.boolean().optional(),
});
// Limity na proces ograniczają pracę i pamięć; identyfikatory klienta nie są uwierzytelnieniem.
export function eventLimiter(perSession=40){
 let minute=-1,total=0;const sessions=new Map<string,number>();
 return (session:string,now=Date.now())=>{
  const current=Math.floor(now/60000);if(minute!==current){minute=current;total=0;sessions.clear();}
  if(total>=600||(sessions.get(session)??0)>=perSession)return false;
  total++;sessions.set(session,(sessions.get(session)??0)+1);return true;
 };
}
export function browserFamily(ua:string){
 return {browser:/FBAN|FBAV/.test(ua)?'facebook':/Instagram/.test(ua)?'instagram':/Edg\//.test(ua)?'edge':/Firefox|FxiOS/.test(ua)?'firefox':/Chrome|CriOS/.test(ua)?'chrome':/Safari/.test(ua)?'safari':'other',
  os:/Android/.test(ua)?'android':/iPhone|iPad|iPod/.test(ua)?'ios':/Windows/.test(ua)?'windows':/Macintosh/.test(ua)?'macos':/Linux/.test(ua)?'linux':'other',
  mobile:/Android|iPhone|iPad|iPod|Mobile/.test(ua),automation_hint:/bot|crawler|spider|Headless/i.test(ua)};
}
export async function boundedJson(req:Request){
 if(Number(req.headers.get('content-length'))>4096)throw Error('size');
 const reader=req.body?.getReader();if(!reader)throw Error('empty');
 let size=0;const chunks:Uint8Array[]=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();throw Error('size');}chunks.push(value);}}
 finally{reader.releaseLock();}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
const allow=eventLimiter(),ingress=eventLimiter(600);
export async function clientEventsRoute(req:Request){
 const origin=req.headers.get('origin')||'',headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'content-type','Cache-Control':'no-store',Vary:'Origin'};
 const respond=(status:number)=>new Response(null,{status,headers});
 if(!/^https:\/\/[^/]+$/.test(origin))return respond(403);
 if(req.method==='OPTIONS')return respond(204);
 if(req.method!=='POST')return respond(405);
 // Globalny limit przed parsowaniem treści i dostępem do bazy.
 if(!ingress('global'))return respond(429);
 try{
  const parsed=clientEvent.safeParse(await boundedJson(req));if(!parsed.success)return respond(400);
  const event=parsed.data;if(!allow(event.session_id))return respond(429);
  let store;try{store=(await baza().query('SELECT live_url FROM stores WHERE id=$1',[event.store_id])).rows[0];}catch{return respond(503);}
  if(!store?.live_url||new URL(store.live_url).origin!==origin)return respond(403);
  try{await baza().query('INSERT INTO store_logs(store_id,step,level,message,payload) VALUES($1,$2,$3,$4,$5::jsonb)',[event.store_id,`checkout.client.${event.event}`,/error/.test(event.event)?'warn':'info','Storefront browser event (client reported)',json({...event,...browserFamily((req.headers.get('user-agent')||'').slice(0,1000)),version:1})]);}
  catch{return respond(503);}
  return respond(204);
 }catch{return respond(400);}
}
