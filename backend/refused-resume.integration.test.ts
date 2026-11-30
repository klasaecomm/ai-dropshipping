// Odrzucenie zlecenia przed jego przyjęciem i zerwana odpowiedź AI na prawdziwym PostgreSQL (jedna polityka
// auto-recovery.ts): sesja wznawia się sama, a prawdziwie nieznany wynik dalej czeka na decyzję operatorki.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { baza, closeDb, initDb } from './db';
import { recoverStale } from './workflow';

const enabled=!!process.env.TEST_DATABASE_URL;
const searchId='00000000-0000-4000-8000-0000000000c2';
const product=(n:number)=>`00000000-0000-4000-8000-0000000000${String(n).padStart(2,'0')}`;
async function stuck(n:number,o:{error:string;callError:string;callSeconds:number;finishedMinutesAgo:number;retries?:number}){
  const productId=product(n);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,$3,'Lampa','l',$4,$5,'https://example.com/l','',30,'Src','{}','P','R','R','N')",[productId,searchId,n,`l${n}`,`example.com/l${n}`]);
  const id=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,error,message,step,max_steps,budget_usd,reserved_usd,deadline_at,finished_at,auto_retries)
    VALUES($1,$2,'supplier','t','t','{}','interrupted',$3,$3,2,24,12,0.5,now()-interval '20 minutes',now()-$4::interval,$5) RETURNING id`,[randomUUID(),productId,o.error,`${o.finishedMinutesAgo} minutes`,o.retries??0])).rows[0].id;
  await baza().query(`INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,error,created_at,finished_at)
    VALUES($1,'agent_step','step-2','{}',true,'uncertain',0.25,$2,now()-interval '30 minutes',now()-interval '30 minutes'+$3::interval)`,[id,o.callError,`${o.callSeconds} seconds`]);
  return id as string;
}
const state=async(id:string)=>(await baza().query(`SELECT s.status,s.auto_retries,s.message,s.next_auto_retry_at IS NOT NULL AS scheduled,s.auto_recovery->>'klasa' AS klasa,(SELECT status FROM app_calls WHERE session_id=s.id) AS call FROM app_sessions s WHERE id=$1`,[id])).rows[0];

describe.skipIf(!enabled)('AI odrzuciło zlecenie przed przyjęciem albo urwało odpowiedź',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  beforeEach(async()=>{
    await baza().query('TRUNCATE app_calls,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
  });
  afterAll(async()=>{await closeDb();});

  it('„Gateway is restarting” od razu po zleceniu: krok to znana porażka do powtórzenia, sesja wraca do kolejki sama',async()=>{
    const id=await stuck(1,{error:'Gateway is restarting',callError:'Gateway is restarting',callSeconds:0,finishedMinutesAgo:5});
    await recoverStale();
    expect(await state(id)).toMatchObject({status:'queued',auto_retries:1,call:'abandoned',message:'Ponawiam automatycznie (próba 1/3): AI chwilowo nie przyjmowało zleceń.'});
    expect((await baza().query('SELECT deadline_at>now() AS ok FROM app_sessions WHERE id=$1',[id])).rows[0].ok).toBe(true);
  });

  it('nie wznawia: świeży błąd, wyczerpane próby, odmowa po długim czekaniu i prawdziwie nieznany wynik',async()=>{
    const fresh=await stuck(2,{error:'AI chwilowo nie przyjmuje zleceń (Gateway is restarting). Nic nie zlecono ani nie naliczono.',callError:'Gateway is restarting',callSeconds:0,finishedMinutesAgo:0});
    const tired=await stuck(3,{error:'Gateway is restarting',callError:'Gateway is restarting',callSeconds:0,finishedMinutesAgo:5,retries:3});
    const slow=await stuck(4,{error:'Gateway is restarting',callError:'Gateway is restarting',callSeconds:120,finishedMinutesAgo:5});
    const unknown=await stuck(5,{error:'The operation was aborted due to timeout',callError:'The operation was aborted due to timeout',callSeconds:0,finishedMinutesAgo:5});
    await recoverStale();
    // Świeża porażka czeka na swój termin (ok. 1 min), wyczerpane próby i nieznany wynik — na człowieka.
    expect(await state(fresh)).toMatchObject({status:'interrupted',call:'failed',scheduled:true});
    expect(await state(tired)).toMatchObject({status:'interrupted',auto_retries:3,scheduled:false,klasa:'exhausted'});
    expect(await state(slow)).toMatchObject({status:'interrupted',call:'uncertain',scheduled:false,klasa:'unknown_paid'});
    expect(await state(unknown)).toMatchObject({status:'interrupted',call:'uncertain',auto_retries:0,scheduled:false,klasa:'unknown_paid'});
  });

  it('pytanie zerwane w trakcie: wznawia samo jak „Wznów z zapisanych danych”, najwyżej 3 razy',async()=>{
    const dropped=await stuck(6,{error:'fetch failed (ECONNRESET)',callError:'fetch failed (ECONNRESET)',callSeconds:22,finishedMinutesAgo:5});
    const old=await stuck(7,{error:'fetch failed',callError:'fetch failed',callSeconds:0,finishedMinutesAgo:5,retries:1});
    const twice=await stuck(8,{error:'fetch failed',callError:'fetch failed',callSeconds:22,finishedMinutesAgo:5,retries:2});
    const timeout=await stuck(9,{error:'The operation was aborted due to timeout',callError:'The operation was aborted due to timeout',callSeconds:630,finishedMinutesAgo:5});
    const fresh=await stuck(10,{error:'fetch failed',callError:'fetch failed',callSeconds:22,finishedMinutesAgo:0});
    const stream='stream error: stream disconnected before completion: stream closed before response.completed';
    const cut=await stuck(11,{error:stream,callError:stream,callSeconds:40,finishedMinutesAgo:5});
    await recoverStale();
    expect(await state(cut)).toMatchObject({status:'queued',auto_retries:1,call:'abandoned',message:'Ponawiam automatycznie (próba 1/3): odpowiedź AI urwała się w trakcie.'});
    expect(await state(dropped)).toMatchObject({status:'queued',auto_retries:1,call:'abandoned',message:'Ponawiam automatycznie (próba 1/3): odpowiedź AI urwała się w trakcie.'});
    expect((await baza().query('SELECT unknown_cost FROM app_sessions WHERE id=$1',[dropped])).rows[0].unknown_cost).toBe(true);
    expect(await state(old)).toMatchObject({status:'queued',auto_retries:2,call:'abandoned'});
    // Trzecia próba czeka ok. 20 minut od porażki, potem jest jeszcze automatyczna.
    expect(await state(twice)).toMatchObject({status:'interrupted',call:'uncertain',auto_retries:2,scheduled:true});
    const wait=(await baza().query("SELECT EXTRACT(EPOCH FROM next_auto_retry_at-finished_at)::int AS s FROM app_sessions WHERE id=$1",[twice])).rows[0].s;
    expect(wait).toBe(20*60);
    await baza().query("UPDATE app_sessions SET next_auto_retry_at=now()-interval '1 second' WHERE id=$1",[twice]);await recoverStale();
    expect(await state(twice)).toMatchObject({status:'queued',call:'abandoned',auto_retries:3,message:'Ponawiam automatycznie (próba 3/3): odpowiedź AI urwała się w trakcie.'});
    // Przekroczony czas odpowiedzi to nieznany wynik, nie zerwanie.
    expect(await state(timeout)).toMatchObject({status:'interrupted',call:'uncertain',auto_retries:0,klasa:'unknown_paid'});
    expect(await state(fresh)).toMatchObject({status:'interrupted',call:'uncertain',auto_retries:0,scheduled:true});
  });

  it('kolejka wznawiania: stare sesje z nowszą wersją etapu albo sprzed doby nie blokują świeżych',async()=>{
    // Cztery stare przerwane sesje, których produkty mają już nowszą wersję etapu — kiedyś zajmowały 3 miejsca na stałe.
    const old:string[]=[];
    for(const n of [20,21,22,23]){const id=await stuck(n,{error:'fetch failed',callError:'fetch failed',callSeconds:22,finishedMinutesAgo:60});old.push(id);
      await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,finished_at) VALUES($1,$2,'supplier','t','t','{}','completed',now())",[randomUUID(),product(n)]);}
    const stale=await stuck(24,{error:'fetch failed',callError:'fetch failed',callSeconds:22,finishedMinutesAgo:60*30});
    const fresh=await stuck(25,{error:'fetch failed',callError:'fetch failed',callSeconds:22,finishedMinutesAgo:5});
    await recoverStale();
    expect(await state(fresh)).toMatchObject({status:'queued',auto_retries:1});
    for(const id of old)expect((await state(id)).status).toBe('interrupted');
    expect((await state(stale)).status).toBe('interrupted');
  });
});
