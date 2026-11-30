// „Usuń produkt” z powodem na prawdziwym PostgreSQL: znika z listy i wyników wyszukiwania, zostaje w bazie.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { baza, closeDb, initDb } from './db';
import { createStage } from './workflow';
import { handler } from './index';
import { knownProducts } from './search/store';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000d1';
const searchId='00000000-0000-4000-8000-0000000000d2';
const call=async(method:string,path:string,body?:any)=>{const r=await handler(new Request(`http://panel.test${path}`,{method,...(body!==undefined?{body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}:{})}));return {status:r!.status,body:await r!.json()};};

describe.skipIf(!enabled)('Usuń produkt',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
  beforeEach(async()=>{
    await baza().query('TRUNCATE app_assets,app_calls,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,77,'Rękawica','r','r','example.com/r','https://example.com/r','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
  });
  afterAll(async()=>{await closeDb();});

  it('znika z listy i z wyników wyszukiwania, zostaje z powodem w „Usunięte”, a wyszukiwanie go nie zaproponuje',async()=>{
    expect((await call('GET','/api/products')).body.products.map((p:any)=>p.id)).toEqual([productId]);
    const running=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'research','t','t','{}','running') RETURNING id",[randomUUID(),productId])).rows[0].id;
    expect((await call('POST',`/api/products/${productId}/delete`,{reason:'x'})).body.error).toMatch(/Trwa praca nad tym produktem \(Research\)\. Usunięcie ją zatrzyma/);
    // „Zatrzymaj pracę i usuń”: praca zatrzymana jak przyciskiem „Zatrzymaj”, produkt usunięty.
    expect((await call('POST',`/api/products/${productId}/delete`,{reason:'Za niska marża. Dostawca za drogi',stop:true})).body).toEqual({id:productId,deleted:true});
    expect((await baza().query('SELECT status FROM app_sessions WHERE id=$1',[running])).rows[0].status).toBe('cancelled');
    expect((await call('POST',`/api/products/${productId}/delete`,{})).body.error).toMatch(/już usunięty/);
    expect((await call('GET','/api/products')).body.products).toEqual([]);
    const removed=(await call('GET','/api/products?deleted=1')).body.products;
    expect(removed).toHaveLength(1);expect(removed[0]).toMatchObject({id:productId,delete_reason:'Za niska marża. Dostawca za drogi'});expect(removed[0].deleted_at).toBeTruthy();
    expect((await call('GET',`/api/search/sessions/${searchId}`)).body.results).toEqual([]);
    expect((await knownProducts()).some(k=>Number(k.ad_id)===77)).toBe(true);
    await expect(createStage(productId,'ads',{request_id:randomUUID()})).rejects.toThrow(/usunięty. Przywróć/);
    expect((await call('GET',`/api/products/${productId}`)).body.product).toMatchObject({deleted_at:expect.any(String)});
    expect((await call('POST',`/api/products/${productId}/restore`,{})).body).toEqual({id:productId,deleted:false});
    expect((await call('GET','/api/products')).body.products.map((p:any)=>[p.id,p.delete_reason])).toEqual([[productId,null]]);
    expect((await call('POST',`/api/products/${randomUUID()}/delete`,{})).status).toBe(409);
  });
});
