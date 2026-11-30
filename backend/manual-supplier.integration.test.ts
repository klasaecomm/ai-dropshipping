// „Dodaj własny produkt” z linkiem do AliExpress: ten link to od razu nasz dostawca.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { baza, closeDb, initDb } from './db';
import { createManualProduct, startLinkedSuppliers } from './manual-create';
import { createStage } from './workflow';

const enabled=!!process.env.TEST_DATABASE_URL;
const LINK='https://pl.aliexpress.com/item/1005006123456789.html?spm=a2g0o&skuId=12000036123456789';
const supplierSessions=async(productId:string)=>(await baza().query("SELECT status,input->'options'->'operator_offer' AS offer,request_id FROM app_sessions WHERE product_id=$1 AND stage='supplier' ORDER BY created_at",[productId])).rows;

describe.skipIf(!enabled)('własny produkt z linkiem do AliExpress',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  beforeEach(async()=>{await baza().query('TRUNCATE app_calls,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');});
  afterAll(async()=>{await closeDb();});

  it('nowy produkt: etap „Dostawca” rusza od razu z tą ofertą i wariantem z linku, bez szukania',async()=>{
    const created=await createManualProduct({name:'Lampa do roślin',aliexpress_url:LINK},[]);
    expect(created.started).toEqual(['store','supplier']);
    const [s]=await supplierSessions(created.id);
    expect(s).toMatchObject({status:'queued',offer:{product_id:'1005006123456789',sku_id:'12000036123456789',url:'https://www.aliexpress.com/item/1005006123456789.html'}});
    const hints=(await baza().query("SELECT input->'options'->>'hints' AS h FROM app_sessions WHERE product_id=$1 AND stage='supplier'",[created.id])).rows[0].h;
    expect(hints).toContain('nie szukaj innych ofert');
    const evidence=(await baza().query('SELECT evidence FROM ai_product_search_results WHERE id=$1',[created.id])).rows[0].evidence;
    expect(evidence.aliexpress).toEqual({product_id:'1005006123456789',url:'https://www.aliexpress.com/item/1005006123456789.html',sku_id:'12000036123456789',link:LINK});
    // Ponowne uruchomienie dopasowania nic nie dubluje (stały identyfikator zlecenia).
    expect(await startLinkedSuppliers()).toEqual([]);
    expect(await supplierSessions(created.id)).toHaveLength(1);
  });

  it('produkty dodane wcześniej: dostawca z ich linku tylko tam, gdzie nie ma gotowego ani trwającego',async()=>{
    const old=await createManualProduct({name:'Stary produkt',aliexpress_url:'https://www.aliexpress.com/item/1005001111111111.html'},[]);
    const ready=await createManualProduct({name:'Z gotowym dostawcą',aliexpress_url:'https://www.aliexpress.com/item/1005002222222222.html'},[]);
    const gone=await createManualProduct({name:'Usunięty',aliexpress_url:'https://www.aliexpress.com/item/1005003333333333.html'},[]);
    // Stan sprzed zmiany: bez etapu „Dostawca” z linku, link bez zapisanego oryginału; jeden ma gotowego dostawcę z wyszukiwania, jeden jest usunięty.
    await baza().query("DELETE FROM app_sessions WHERE stage='supplier'");
    await baza().query("UPDATE ai_product_search_results SET evidence=evidence #- '{aliexpress,link}' #- '{aliexpress,sku_id}'");
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'supplier','t','t','{}','completed',$3,now())",[randomUUID(),ready.id,{summary:'s',selected_product:{ready:true}}]);
    await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,'supplier','t','t','{}','partial',$3,now())",[randomUUID(),old.id,{summary:'Nie potwierdzono oferty.'}]);
    await baza().query('UPDATE ai_product_search_results SET deleted_at=now() WHERE id=$1',[gone.id]);
    expect(await startLinkedSuppliers()).toEqual([old.id]);
    const sessions=await supplierSessions(old.id);
    expect(sessions.at(-1)).toMatchObject({status:'queued',offer:{product_id:'1005001111111111',sku_id:null}});
    expect(await supplierSessions(ready.id)).toHaveLength(1);
    expect(await supplierSessions(gone.id)).toHaveLength(0);
    // Gdy ten etap się skończy bez wyniku, kolejny start serwera nie zleca go w kółko.
    await baza().query("UPDATE app_sessions SET status='partial' WHERE product_id=$1 AND stage='supplier' AND status='queued'",[old.id]);
    expect(await startLinkedSuppliers()).toEqual([]);
  });

  it('wyszukiwanie ze zgubioną odpowiedzią AI blokuje automat, ale „Ustaw jako dostawcę” operatorki je zamyka',async()=>{
    const p=await createManualProduct({name:'Lampka do czytania',aliexpress_url:'https://www.aliexpress.com/item/1005004444444444.html'},[]);
    await baza().query("DELETE FROM app_sessions WHERE stage='supplier'");
    const old=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,error,step,max_steps,budget_usd,reserved_usd,finished_at)
      VALUES($1,$2,'supplier','t','t','{}','interrupted','fetch failed',6,24,12,1.5,now()) RETURNING id`,[randomUUID(),p.id])).rows[0].id;
    const call=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,error,finished_at) VALUES($1,'agent_step','step-6','{}',true,'uncertain',0.25,'fetch failed',now()) RETURNING id",[old])).rows[0].id;
    expect(await startLinkedSuppliers()).toEqual([]);
    await expect(createStage(p.id,'supplier',{request_id:randomUUID(),supplier_url:'https://www.aliexpress.com/item/1005004444444444.html'})).rejects.toThrow(/nierozliczoną operację/);
    const r=await createStage(p.id,'supplier',{request_id:randomUUID(),supplier_url:'https://www.aliexpress.com/item/1005004444444444.html',new_version:true,recovery_session_id:old,acknowledge_missing_response:true,confirmed_call_ids:[call]});
    expect(r.created).toBe(true);
    expect((await baza().query('SELECT status FROM app_calls WHERE id=$1',[call])).rows[0].status).toBe('abandoned');
    expect((await supplierSessions(p.id)).at(-1)).toMatchObject({status:'queued',offer:{product_id:'1005004444444444'}});
  });
});
