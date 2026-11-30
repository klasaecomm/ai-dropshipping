// Lista produktów niesie stan naszego sklepu: panel liczy z niego etap „Sklep” na ścieżce produktu.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { baza, closeDb, initDb } from './db';
import { handler } from './index';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000e1';
const searchId='00000000-0000-4000-8000-0000000000e2';
const list=async()=>{const r=await handler(new Request('http://panel.test/api/products'));return (await r!.json()).products;};
async function build(status:string,minutesAgo:number,source='ai'){
  const draft=randomUUID();
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,$2,$3,$4,'h','koffiracha','v','{}','awaiting_instruction')",[draft,source,productId,randomUUID()]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,status,created_at) VALUES($1,$2,$3,'v',$4,now()-make_interval(mins=>$5))",[randomUUID(),draft,randomUUID(),status,minutesAgo]);
}

describe.skipIf(!enabled)('Lista produktów: stan naszego sklepu',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  beforeEach(async()=>{
    await baza().query('TRUNCATE store_build_runs,store_build_drafts,app_assets,app_calls,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,78,'Kompresor','k','k','example.com/k','https://example.com/k','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
  });
  afterAll(async()=>{await closeDb();});

  it('bez budowy: brak stanu; potem najnowsza budowa i to, czy któraś jest gotowa (tylko budowy panelu ai)',async()=>{
    expect((await list())[0]).toMatchObject({id:productId,store_status:null,store_ready:false});
    await build('ready',30,'main');
    expect((await list())[0]).toMatchObject({store_status:null,store_ready:false});
    await build('failed',20);
    expect((await list())[0]).toMatchObject({store_status:'failed',store_ready:false});
    await build('ready',10);
    await build('building',1);
    expect((await list())[0]).toMatchObject({store_status:'building',store_ready:true});
  });
  // Sklep stojący na zatwierdzeniu ceny jest decyzją człowieka, nie pracą w toku.
  it('sklep czekający na decyzję człowieka: store_operator_wait bez pełnego powodu na liście',async()=>{
    await build('queued',1);
    await baza().query("UPDATE store_build_runs SET sale_stage='setup',error='Cena czeka na Twoje zatwierdzenie: w kroku „Cena” wpisz cenę i kliknij „Zatwierdź cenę”.'");
    const [row]=await list();
    expect(row).toMatchObject({store_status:'queued',store_sale_stage:'setup',store_operator_wait:'price'});
    expect(row).not.toHaveProperty('store_error');
    await baza().query("UPDATE store_build_runs SET error=NULL");
    expect((await list())[0]).toMatchObject({store_status:'queued',store_operator_wait:null});
  });
  it('szukanie dostawcy z panelu dopiero po reklamach i sklepie konkurencji; wklejony link działa od razu',async()=>{
    const start=(body:any)=>handler(new Request(`http://panel.test/api/products/${productId}/stages/supplier/start`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({request_id:randomUUID(),...body})}));
    const blocked=await start({});expect(blocked!.status).toBe(409);expect((await blocked!.json()).error).toMatch(/reklamy i sklep konkurencji/);
    const session=(stage:string)=>baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,deadline_at) VALUES($1,$2,$3,'p','v','{}','completed','{\"ok\":true}',now()+interval '1 hour')",[randomUUID(),productId,stage]);
    await session('ads');
    const onlyStore=await start({});expect(onlyStore!.status).toBe(409);expect((await onlyStore!.json()).error).toMatch(/sklep konkurencji/);
    // Wklejony link do oferty nie czeka na konkurencję (gdy brak innych blokad, etap rusza albo odpowiada własnym komunikatem).
    const pasted=await start({supplier_url:'https://www.aliexpress.com/item/1005000000000102.html'});expect(pasted!.status).not.toBe(409);
  });
});
