// Automatyczna próba kopii (auto-recovery.ts → resumeSession z auto) ponawia tylko filmy z odnawialną przyczyną:
// film zatrzymany merytorycznie (zgodność z SKU, prośba o potwierdzenie) czeka na człowieka bez nowej tury produkcji, a film zablokowany
// chwilowo nieaktywną sesją rusza od nowa. „Wznów” operatorki (bez auto) puszcza oba jak dotąd.
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {produceCopyJob} from './copy-video';

const enabled=!!process.env.TEST_DATABASE_URL;
const SKU='Reklama internet-700: Blokada zgodności SKU: wybrane zdjęcie żółtego SKU nie pokazuje złącza ani sterownika; poproszono operatora o potwierdzenie.';
const NIEAKTYWNA='Produkcja zablokowana przed pierwszą płatną generacją. reserve_operation zwróciło isError=true: „Sesja nie jest aktywna. Poczekaj na wznowienie; nie wysłano generacji.”';
class Tura extends Error {}

describe.skipIf(!enabled)('kopia filmu w automatycznej próbie',()=>{
 let product='';
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE ai_product_search_sessions CASCADE');const sid=randomUUID();product=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,target,prompt,settings,status) VALUES($1,$2,5,'test','{}','complete')",[sid,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,evidence,problem,reason,risks,next_check) VALUES($1,$2,7,'Szlafrok','f','f','example.com/k','https://example.com/k','',30,'{}','p','r','r','n')",[product,sid]);
 });
 afterAll(async()=>{await baza().query('TRUNCATE ai_product_search_sessions CASCADE');await closeDb();});
 async function blocked(blocker:string,auto:any){
  // Jedna aktywna sesja etapu na produkt i rynek: poprzedni przypadek kończymy.
  await baza().query("UPDATE app_sessions SET status='completed' WHERE product_id=$1 AND status='running'",[product]);
  const s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,budget_usd,auto_recovery) VALUES($1,$2,'creatives','t','t','{}','running',40,$3) RETURNING *",[randomUUID(),product,auto])).rows[0];
  const asset=(await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,'source','zrodlo.mp4','video/mp4',1,$3,'k') RETURNING id",[product,s.id,randomUUID()])).rows[0].id;
  const job=(await baza().query("INSERT INTO ad_copy_jobs(session_id,source_ad_id,source_asset_id,source_probe,context,status,blocker) VALUES($1,'internet-700',$2,'{\"duration_s\":12}','{\"photo_ids\":[],\"format\":\"9:16\"}','blocked',$3) RETURNING *",[s.id,asset,blocker])).rows[0];
  return {s,job};
 }
 // Atrapa: każda próba nowej tury produkcji kończy się od razu (zaczyna się od notatki postępu).
 const run=({s,job}:{s:any;job:any})=>produceCopyJob(s,{progress:async()=>{throw new Tura('nowa tura produkcji');}} as any,job,{name:'Reklama internet-700',label:'Kopia filmu internet-700'} as any);

 it('blokada merytoryczna: automatyczna próba nie zleca nowej tury, brak zostaje z tym samym powodem',async()=>{
  await expect(run(await blocked(SKU,{proba:1,w_toku:true}))).rejects.toThrow(`Reklama internet-700: ${SKU}. Zapisano zlecenia; nie powtórz generacji.`);
 });
 it('blokada chwilowa (sesja nieaktywna przy rezerwacji) i „Wznów” operatorki: nowa tura jak dotąd',async()=>{
  await expect(run(await blocked(NIEAKTYWNA,{proba:1,w_toku:true}))).rejects.toBeInstanceOf(Tura);
  await expect(run(await blocked(SKU,null))).rejects.toBeInstanceOf(Tura);
 });
});
