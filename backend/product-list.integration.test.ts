// Wydajność: lista produktów bierze streszczenia etapów (product-list.ts) — ścieżka, stan, następny krok i nasza
// marka mają wyjść takie same jak z pełnych etapów (getStages), a lista ma ważyć ułamek. Miniatury zdjęć robi serwer raz.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { baza, closeDb, initDb } from './db';
import { PRODUCT_QUERY, getStages, productRow } from './workflow';
import { listStages, productMarkets } from './product-list';
import { saveAsset, serveAsset } from './assets';
import { LEGACY_MARKET_ID } from './markets';
import { trackOf } from '../frontend/src/lib/pipeline';
import { nextStepOf } from '../frontend/src/components/next-step';
import { ourBrand, productStatus } from '../frontend/src/components/common';

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000f1';
const searchId='00000000-0000-4000-8000-0000000000f2';
const session=async(stage:string,status:string,result:any,minutesAgo:number,input:any={})=>{
  const id=randomUUID();
  await baza().query(`INSERT INTO app_sessions(id,request_id,product_id,stage,status,prompt,prompt_version,input,result,message,created_at,updated_at)
    VALUES($1,$2,$3,$4,$5,'p','v',$6,$7,'Stan etapu',now()-make_interval(mins=>$8),now()-make_interval(mins=>$8))`,[id,randomUUID(),productId,stage,status,input,result,minutesAgo]);
  return id;
};
const heavy='x'.repeat(20000);
const view=(row:any,stages:any)=>{
  const product={...productRow(row),stages};
  const status=productStatus(product as any);
  return {track:trackOf(product as any).map(block=>[block.key,block.state,block.note]),step:nextStepOf(product as any),status:[status.key,status.label,status.tab],brand:ourBrand(product as any)};
};

describe.skipIf(!enabled)('Lista produktów: streszczenia etapów',()=>{
  beforeAll(async()=>{
    process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
    process.env.ASSET_DIR=await mkdtemp(path.join(os.tmpdir(),'lista-pliki-'));process.env.THUMB_DIR=await mkdtemp(path.join(os.tmpdir(),'lista-miniatury-'));
    await initDb();
  });
  beforeEach(async()=>{
    await baza().query('TRUNCATE app_assets,app_calls,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,78,'Kompresor','k','k','example.com/k','https://example.com/k','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
  });
  afterAll(async()=>{await closeDb();});

  it('ścieżka, następny krok, stan i nasza marka jak z pełnych etapów, przy ułamku danych',async()=>{
    const selected={ready:true,product_id:'1005',sku_id:'1',details:{title:'Kompresor',descriptionHtml:heavy}};
    await session('ads','completed',{ads:[{id:1,source:'gethookd',transcript:heavy},{id:2,source:'gethookd'}]},60);
    await session('store','completed',{sections:[heavy]},55);
    await session('supplier','completed',{selected_product:selected,offers:[heavy]},50);
    await session('research','completed',{product_basis:{policy:'stara'},documents:{raport:heavy}},45,{previous:{supplier:{selected_product:selected}}});
    await session('brand','completed',{name:'Świdrek',logo_asset_id:'00000000-0000-4000-8000-0000000000aa',palette:{primary:'#102C37'},approval:{status:'pending'},story:heavy},40);
    await session('creatives','completed',{creative_flow:'copy_v1',creatives:[{asset_id:'a',script:heavy},{asset_id:'b'}]},30);
    await session('own','failed',{angles:[heavy]},20);
    const [row]=(await baza().query(PRODUCT_QUERY+' WHERE p.id=$1',[productId])).rows;
    const full=await getStages(productId,LEGACY_MARKET_ID);
    const list=(await listStages([row],LEGACY_MARKET_ID)).get(productId);
    expect(view(row,list)).toEqual(view(row,full));
    // Research sprzed obecnej metody: lista też wie, że jest nieaktualny.
    expect(list!.find((stage:any)=>stage.key==='research')?.outdated).toBe((full as any[]).find(stage=>stage.key==='research')?.outdated);
    expect(view(row,list).brand.name).toBe('Świdrek');
    expect(JSON.stringify(list).length).toBeLessThan(JSON.stringify(full).length/10);
  });

  it('wyprzedany sam główny wariant: lista mówi to samo co pełne etapy, bez listy wariantów',async()=>{
    // Mata pod kran: 3 z 9 wariantów po 0 sztuk, główny wśród nich.
    const refresh={at:'2026-11-05T13:32:07.897Z',status:'unavailable',reason:'sku_unavailable',problem:'0 sztuk.',confirmed:{status:'unavailable',at:'2026-11-05T13:32:07.897Z',reason:'sku_unavailable',problem:'0 sztuk.'},
      variants:[{sku_id:'1',stock:0,saleable:false},{sku_id:'2',stock:39,saleable:true},{sku_id:'3',stock:0,saleable:false},{sku_id:'4',stock:2,saleable:true}]};
    await session('supplier','completed',{selected_product:{ready:true,product_id:'9',sku_id:'1',offer_refresh:refresh}},50);
    const [row]=(await baza().query(PRODUCT_QUERY+' WHERE p.id=$1',[productId])).rows;
    const full=await getStages(productId,LEGACY_MARKET_ID);
    const list=(await listStages([row],LEGACY_MARKET_ID)).get(productId);
    const offer=list!.find((stage:any)=>stage.key==='supplier')?.result?.selected_product?.offer_refresh;
    expect(offer?.others_in_stock).toBe(2);expect(offer?.variants).toBeUndefined();
    expect(view(row,list).step?.label).toBe('AliExpress: główny wariant niedostępny — wybierz inny');
    expect(view(row,list)).toEqual(view(row,full));
  });

  it('kraje produktu z flagą i stanem pracy rynku — wszystkie produkty jednym odczytem, w kolejności dodania',async()=>{
    const other=randomUUID();
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,79,'Lampa','l','l','example.com/l','https://example.com/l','',30,'Src','{}','P','R','R','N')",[other,searchId]);
    await baza().query("INSERT INTO product_markets(product_id,market_id,added_at) VALUES($1,'de-DE',now()-interval '2 hours'),($1,'it-IT',now()),($2,'cs-CZ',now())",[productId,other]);
    // Polska z prac sprzed rynków (market_id NULL): gotowe kopie. Niemcy: Własne trwają, a starsza kopia DE stanęła.
    await session('creatives','completed',{creative_flow:'copy_v1',creatives:[{asset_id:'a'}]},30);
    const deCopy=await session('creatives','failed',{creatives:[]},20);const deOwn=await session('own','running',null,10);
    await baza().query("UPDATE app_sessions SET market_id='de-DE' WHERE id=ANY($1::uuid[])",[[deCopy,deOwn]]);
    const markets=await productMarkets([productId,other]);
    expect(markets.get(productId)).toEqual([{id:'de-DE',country:'DE',state:'working'},{id:'pl-PL',country:'PL',state:'done'},{id:'it-IT',country:'IT',state:'idle'}]);
    expect(markets.get(other)).toEqual([{id:'cs-CZ',country:'CZ',state:'idle'}]);
    // Koniec pracy DE: zostaje błąd ostatniej kopii DE.
    await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[deOwn]);
    expect((await productMarkets([productId])).get(productId)![0]).toEqual({id:'de-DE',country:'DE',state:'error'});
    // Częściowe kopie z kreacjami to gotowa praca, nie błąd (jak ścieżka produktu).
    await baza().query("UPDATE app_sessions SET status='partial',result='{\"creatives\":[{\"asset_id\":\"b\"}]}' WHERE id=$1",[deCopy]);
    expect((await productMarkets([productId])).get(productId)![0]).toEqual({id:'de-DE',country:'DE',state:'done'});
    expect((await productMarkets([])).size).toBe(0);
    // Sklep kraju (wersje językowe): opublikowany przed nowszym w budowie, wersja DE czeka na „Opublikuj”, Włochy bez sklepu.
    const shop=async(market:string,status:string,published:boolean,minutes:number)=>{const draft=randomUUID();
      await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status,market_id) VALUES($1,'ai',$2,$3,'h','t','1','{}','awaiting_instruction',$4)",[draft,productId,randomUUID(),market]);
      await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,status,published_hash,market_id,created_at) VALUES($1,$2,$3,'t',$4,$5,$6,now()-make_interval(mins=>$7))",[randomUUID(),draft,randomUUID(),status,published?'a'.repeat(64):null,market,minutes]);};
    await shop('pl-PL','ready',true,60);await shop('pl-PL','building',false,0);await shop('de-DE','awaiting_publish',false,0);
    expect((await productMarkets([productId])).get(productId)).toEqual([{id:'de-DE',country:'DE',state:'done',store:'publish'},{id:'pl-PL',country:'PL',state:'done',store:'live'},{id:'it-IT',country:'IT',state:'idle'}]);
    await baza().query('DELETE FROM store_build_runs WHERE draft_id IN (SELECT id FROM store_build_drafts WHERE product_id=$1)',[productId]);await baza().query('DELETE FROM store_build_drafts WHERE product_id=$1',[productId]);
  });

  it('miniatura zdjęcia: mniejsza, trzymana długo; inna szerokość i inne pliki — oryginał',async()=>{
    const sessionId=await session('store','completed',{},5);
    const png=execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',"nullsrc=s=800x600,geq=lum='random(1)*255':cb=128:cr=128",'-frames:v','1','-f','image2pipe','-vcodec','png','-']);
    const asset=await saveAsset(productId,sessionId,{bytes:png,name:'zdjecie.png',mimeType:'image/png',kind:'source'});
    const thumb=await serveAsset(String(asset.id),'160');
    expect(thumb.headers.get('content-type')).toMatch(/^image\/(webp|png)$/);
    expect(thumb.headers.get('cache-control')).toContain('immutable');
    const bytes=Buffer.from(await thumb.arrayBuffer());
    expect(bytes.length).toBeLessThan(png.length/4);
    expect((await serveAsset(String(asset.id),'161')).headers.get('content-length')).toBe(String(png.length));
    expect(Buffer.from(await (await serveAsset(String(asset.id),'160')).arrayBuffer()).equals(bytes)).toBe(true);
  });
});
