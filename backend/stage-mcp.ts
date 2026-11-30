// Narzędzia aplikacji dla etapu prowadzonego jako sesja agenta w środowisku wykonawczym (
// jeden etap = jedna sesja). Agent woła te same narzędzia co dawna pętla aplikacji (AliExpress, GetHookd, archiwa),
// z tą samą rezerwacją, księgą wywołań i limitami; o kolejnym kroku decyduje agent, nie aplikacja.
// Serwer MCP (JSON-RPC przez HTTP) jest przypięty do jednej sesji etapu kluczem z nagłówka Authorization;
// pliki produktu agent pobiera pod podpisanymi adresami i ogląda sam.
import {ensureFile} from './store-object-files';
import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {baza} from './db';
import {assetRoot} from './assets';
import {jezyk,localizePrompt} from './market-language';
import {sessionMarket} from './markets';

export const appOrigin=()=>process.env.APP_ORIGIN||'http://localhost:8080';
const origin=appOrigin;
const secret=()=>process.env.APP_SESSION_SECRET||'';
const sha=(value:string)=>createHash('sha256').update(value).digest();
const same=(a:string,b:string)=>!!secret()&&timingSafeEqual(sha(a),sha(b));
export const stageCapability=(sessionId:string)=>createHmac('sha256',secret()).update('stage-agent:'+sessionId).digest('base64url');
const assetToken=(sessionId:string,assetId:string)=>createHmac('sha256',secret()).update(`stage-asset:${sessionId}:${assetId}`).digest('base64url');
export const stageAssetUrl=(sessionId:string,assetId:string)=>`${origin()}/api/stage/${sessionId}/asset/${assetId}?t=${assetToken(sessionId,assetId)}`;
/** Serwer MCP „aplikacja” dla sesji etapu: adres i nagłówek idą w zleceniu sesji (mcp.servers). */
export function stageMcpServer(sessionId:string){
 return {name:'aplikacja',url:`${origin()}/api/stage/${sessionId}/mcp`,headers:{Authorization:`Bearer ${stageCapability(sessionId)}`}};
}

export type StageTool={name:string;description:string;inputSchema:Record<string,unknown>};
/** Wykonanie narzędzia w imieniu sesji etapu — dostarcza workflow (rezerwacja, księga, limity). */
export type StageToolHost={
 tools(session:any):StageTool[];
 call(session:any,name:string,args:any):Promise<unknown>;
};
let host:StageToolHost|null=null;
export function registerStageToolHost(next:StageToolHost){host=next;}

function rpcError(id:unknown,code:number,message:string){return Response.json({jsonrpc:'2.0',id,error:{code,message}});}

/** Ogólny serwer MCP sesji agenta: ten sam protokół dla etapów produktu i dla „Szukaj z AI”. */
export type McpHost<T>={load(id:string):Promise<T|null>;tools(ctx:T):StageTool[];call(ctx:T,name:string,args:any):Promise<unknown>};
export function mcpCapability(scope:string,id:string){return createHmac('sha256',secret()).update(`${scope}:${id}`).digest('base64url');}
export async function handleMcp<T>(req:Request,id:string,capability:string,mcpHost:McpHost<T>|null,serverName='aplikacja'){
 if(req.method!=='POST')return new Response(null,{status:405});
 const token=(req.headers.get('authorization')??'').replace(/^Bearer\s+/i,'');
 if(!token||!same(capability,token))return Response.json({error:'Brak dostępu'},{status:401});
 let body:any;try{body=await req.json();}catch{return rpcError(null,-32700,'Nieczytelny JSON');}
 const rid=body?.id??null;
 const reply=(result:unknown)=>Response.json({jsonrpc:'2.0',id:rid,result});
 if(typeof body?.method==='string'&&body.method.startsWith('notifications/'))return new Response(null,{status:202});
 if(body?.method==='initialize')return reply({protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:serverName,version:'1.0.0'}});
 if(body?.method==='ping')return reply({});
 const ctx=mcpHost?await mcpHost.load(id):null;
 if(!ctx||!mcpHost)return rpcError(rid,-32001,'Nieznana sesja');
 if(body?.method==='tools/list')return reply({tools:mcpHost.tools(ctx)});
 if(body?.method==='tools/call'){
  try{const result=await mcpHost.call(ctx,String(body.params?.name??''),body.params?.arguments??{});return reply({content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result,isError:false});}
  catch(error){return reply({content:[{type:'text',text:error instanceof Error?error.message:String(error)}],isError:true});}
 }
 return rpcError(rid,-32601,'Method not found');
}

export async function stageMcp(req:Request,sessionId:string){
 return handleMcp(req,sessionId,stageCapability(sessionId),host?{load:stageSession,tools:(ctx:any)=>localizedTools(host!.tools(ctx),ctx),call:async(ctx:any,name:string,args:any)=>localizedRules(await host!.call(ctx,name,args),ctx)}:null);
}
// Rynek klienta sesji: opisy narzędzi i zasady zwracane w get_context (pola rules/zasady/instructions)
// dostają język klienta; dane (research, oferta, wyniki) zostają bez zmian. Sesje PL bez zmian.
const RULE_KEYS=new Set(['rules','zasady','instructions','instrukcja','instruction','method','zasady_tekstu']);
function localizedTools(tools:StageTool[],s:any){
 const j=jezyk(sessionMarket(s));if(j.polski)return tools;
 const walk=(v:any):any=>typeof v==='string'?localizePrompt(v,j):Array.isArray(v)?v.map(walk):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,k==='description'||typeof x==='object'?walk(x):x])):v;
 return tools.map(t=>({...t,description:localizePrompt(t.description,j),inputSchema:walk(t.inputSchema)}));
}
function localizedRules(result:unknown,s:any):unknown{
 const j=jezyk(sessionMarket(s));if(j.polski)return result;
 const deep=(v:any):any=>typeof v==='string'?localizePrompt(v,j):Array.isArray(v)?v.map(deep):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,deep(x)])):v;
 const walk=(v:any):any=>Array.isArray(v)?v.map(walk):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,RULE_KEYS.has(k)?deep(x):walk(x)])):v;
 return walk(result);
}
/** Sesja etapu wykonująca narzędzia. Rozmowa środowiska niesie serwer MCP sesji etapu, która ją zaczęła; gdy kolejna
 * sesja etapu kontynuuje tę rozmowę (np. zmiana marki), narzędzia wykonuje ta trwająca (options.agent_conversation). */
async function stageSession(id:string){
 const row=(await baza().query('SELECT * FROM app_sessions WHERE id=$1',[id])).rows[0]??null;
 if(!row||row.status==='running')return row;
 return (await baza().query("SELECT * FROM app_sessions WHERE product_id=$1 AND stage=$2 AND status='running' AND input->'options'->>'agent_conversation'=$3 ORDER BY created_at DESC LIMIT 1",[row.product_id,row.stage,id])).rows[0]??row;
}
/** Plik produktu dla agenta sesji etapu (zdjęcia źródłowe, SKU, wygenerowane materiały). */
export async function stageAsset(req:Request,sessionId:string,assetId:string){
 if(!['GET','HEAD'].includes(req.method))return new Response(null,{status:405});
 const token=new URL(req.url).searchParams.get('t')??'';
 if(!token||!same(assetToken(sessionId,assetId),token))return Response.json({error:'Brak dostępu'},{status:401});
 const row=(await baza().query('SELECT a.* FROM app_assets a JOIN app_sessions s ON s.product_id=a.product_id WHERE s.id=$1 AND a.id=$2',[sessionId,assetId])).rows[0];
 if(!row)return new Response(null,{status:404});
 try{
  const bytes=await readFile(await ensureFile(row.storage_key,row.sha256));
  return new Response(req.method==='HEAD'?null:bytes,{headers:{'content-type':row.mime_type,'content-length':String(bytes.length),'cache-control':'private,no-store'}});
 }catch{return new Response(null,{status:404});}
}

/** Werdykt porównania zdjęć wydany przez samego agenta (bez osobnego zapytania do modelu), zapisany w księdze
 * w kształcie compare_source_media, więc odbiór etapu sprawdza go tak samo jak dawne porównanie. */
export async function recordAgentComparison(session:any,args:{source_asset_id:string;candidate_asset_id:string;product_match:boolean|null;same_use_case:boolean|null;observations:string[];discrepancies?:string[]},version:string){
 const ids=[args.source_asset_id,args.candidate_asset_id];
 if(ids[0]===ids[1])throw new Error('Porównaj dwa różne pliki: znany produkt i SKU.');
 const rows=(await baza().query('SELECT id,kind FROM app_assets WHERE product_id=$1 AND id=ANY($2::uuid[])',[session.product_id,ids])).rows;
 if(rows.length!==2||rows.some((r:any)=>r.kind!=='source'))throw new Error('Oba pliki muszą być zapisanymi zdjęciami źródłowymi tego produktu (kind=source).');
 const result={visual_analysis:'agent_own_view',review_version:version,source_comparison_asset_ids:ids,
  observed:ids.map((asset_id,index)=>({image_number:index+1,asset_id,assessment_role:'reference'})),
  result:{product_match:args.product_match,same_use_case:args.same_use_case,observations:args.observations,discrepancies:args.discrepancies??[],
   publication_ready:false,publication_issues:['Źródła wyłącznie do wewnętrznego porównania produktu; bez zatwierdzenia publikacji.']}};
 await baza().query(`INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,result,finished_at)
  VALUES($1,'compare_source_media',$2,$3,false,'complete',$4,now())`,[session.id,'agent-'+randomUUID(),{asset_ids:ids,reviewer:'agent'},result]);
 return {recorded:true,product_match:args.product_match,same_use_case:args.same_use_case};
}

/** Samoocena agenta sesji (sesja sama weryfikuje swoją pracę, bez osobnego modelu oceniającego).
 * Zapis w księdze w kształcie inspect_media i visual_review na pliku, więc strażnicy publikacji (assertReviewedProductAsset)
 * sprawdzają ją tak samo jak dawną ocenę: cel = wygenerowany plik, referencje = zdjęcia produktu, które agent obejrzał. */
export async function recordAgentAssessment(session:any,args:{target_asset_id:string;reference_asset_ids:string[];product_match:boolean;publication_ready:boolean;publication_issues?:string[];observations:string[]},version:string){
 const refs=[...new Set(args.reference_asset_ids)].filter(id=>id!==args.target_asset_id);
 if(!refs.length)throw new Error('Oceń wygenerowany plik obok zdjęć produktu: podaj reference_asset_ids, które obejrzałeś.');
 const ids=[args.target_asset_id,...refs];
 const rows=(await baza().query('SELECT id,kind FROM app_assets WHERE product_id=$1 AND id=ANY($2::uuid[])',[session.product_id,ids])).rows;
 if(rows.length!==ids.length)throw new Error('Wszystkie pliki muszą należeć do tego produktu.');
 if(rows.find((r:any)=>r.id===args.target_asset_id)?.kind!=='generated')throw new Error('target_asset_id musi wskazywać wygenerowany plik.');
 const issues=(args.publication_issues??[]).map(String).filter(Boolean);
 const ready=args.publication_ready===true&&args.product_match===true&&!issues.length;
 const result={visual_analysis:'agent_own_view',review_version:version,assessment_asset_ids:[args.target_asset_id],
  observed:ids.map((asset_id,index)=>({image_number:index+1,asset_id,assessment_role:index===0?'target':'reference'})),
  result:{product_match:args.product_match,publication_ready:ready,publication_issues:issues,observations:args.observations,discrepancies:[]}};
 const call=(await baza().query(`INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,result,finished_at)
  VALUES($1,'inspect_media',$2,$3,false,'complete',$4,now()) RETURNING id`,[session.id,'agent-'+randomUUID(),{asset_ids:ids,target_asset_ids:[args.target_asset_id],reviewer:'agent'},result])).rows[0];
 await baza().query("UPDATE app_assets SET metadata=metadata||$2::jsonb WHERE id=$1 AND kind='generated'",[args.target_asset_id,JSON.stringify({visual_review:{product_match:args.product_match,
  publication_ready:ready,publication_issues:issues,review_version:version,discrepancies:[],session_id:session.id,call_id:call.id,coverage:'agent_own_view',reviewer:'agent'}})]);
 return {call_id:call.id,product_match:args.product_match,publication_ready:ready,publication_issues:issues};
}
