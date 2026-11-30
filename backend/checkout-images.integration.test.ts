import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {promisify} from 'node:util';
import {baza,closeDb,initDb} from './db';
import {analyzePackshot,checkoutImagesTick,checkoutLineImages,drainPackshots,framePackshot,preparePackshot,probeSize,queueCheckoutImages,syncStripeProductImages} from './checkout-images';
import {storefront} from './store-runtime';
import {snapshotMarket} from '../shared/markets';
import {commerceEnv,fakeStripe,resetCommerce,routeFetch,seedStore} from './test-fixtures/commerce';
const exec=promisify(execFile);
// Zdjęcia pozycji kasy Stripe: packshot każdego koloru na bieli — piksele i kadr na prawdziwym ffmpeg,
// kolejka i serwowanie na prawdziwej bazie; generator obrazów i ocena wizualna podstawione.
async function image(filter:string,size='1024x1024'){
 const dir=await mkdtemp(path.join(os.tmpdir(),'packshot-test-'));
 try{const out=path.join(dir,'x.png');await exec('ffmpeg',['-v','error','-y','-f','lavfi','-i',`color=c=white:s=${size}`,'-vf',filter,'-frames:v','1',out]);return await readFile(out);}
 finally{await rm(dir,{recursive:true,force:true});}
}
// Zdjęcie koloru ze sklepu (WebP 96×96: różowy prostokąt na bieli) — lokalny ffmpeg nie musi mieć kodera WebP.
const PINK_WEBP=Buffer.from('UklGRjQAAABXRUJQVlA4TCgAAAAvX8AXAA/wtP/5f+3//McDFLVtA/Xgz2nMQqHaK6L/E6CFHkA/xzgB','base64');
// Produkt: czerwony prostokąt poza środkiem kadru z jasnym cieniem pod spodem.
const product=()=>image('drawbox=x=120:y=260:w=300:h=420:color=red@1:t=fill,drawbox=x=110:y=680:w=320:h=24:color=0xDDDDDD@1:t=fill');
describe('packshot do kasy: piksele i kadr',()=>{
 it('produkt na bieli: zaliczony, kwadrat 1000×1000 z produktem na środku i równym marginesem',async()=>{
  const raw=await product(),a=await analyzePackshot(raw);
  expect(a.ok).toBe(true);expect(a.borderWhite).toBeGreaterThan(0.99);
  const framed=await framePackshot(raw,a);expect(await probeSize(framed)).toEqual({width:1000,height:1000});
  const b=await analyzePackshot(framed);expect(b.ok).toBe(true);
  const cx=b.bbox!.x+b.bbox!.w/2,cy=b.bbox!.y+b.bbox!.h/2;
  expect(Math.abs(cx-128)).toBeLessThan(4);expect(Math.abs(cy-128)).toBeLessThan(4);
  expect(Math.max(b.bbox!.w,b.bbox!.h)).toBeGreaterThan(205);expect(Math.max(b.bbox!.w,b.bbox!.h)).toBeLessThan(225);
 });
 it('tło sceny, ucięty produkt i pusty kadr — niezaliczone z powodem',async()=>{
  const scene=await analyzePackshot(await image('drawbox=x=0:y=0:w=1024:h=1024:color=0x556B2F@1:t=fill,drawbox=x=300:y=300:w=300:h=300:color=white@1:t=fill'));
  expect(scene.ok).toBe(false);expect(scene.issues).toContain('Tło przy krawędziach nie jest białe');
  const cut=await analyzePackshot(await image('drawbox=x=0:y=200:w=500:h=500:color=blue@1:t=fill'));
  expect(cut.issues).toContain('Produkt dotyka krawędzi kadru (może być ucięty)');
  expect((await analyzePackshot(await image('null'))).issues).toContain('Na obrazie nie ma produktu');
  // WebP z paczki sklepu też jest czytany.
  expect((await analyzePackshot(PINK_WEBP)).ok).toBe(true);
 });
});
describe.skipIf(!process.env.TEST_DATABASE_URL)('packshot do kasy: kolejka, plik i linie kasy',()=>{
 let root:string,buildId:string,research:string,hash:string;
 const SHOP='https://shops.packshot.test';
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();root=await mkdtemp(path.join(os.tmpdir(),'packshot-db-'));});
 afterAll(async()=>{await closeDb();await rm(root,{recursive:true,force:true});});
 afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
 beforeEach(async()=>{
  commerceEnv(vi);vi.stubEnv('ASSET_DIR',root);vi.stubEnv('STORE_SHOP_ORIGIN',SHOP);vi.stubEnv('FLEET_VISION_ENABLED','true');
  await resetCommerce();await baza().query('TRUNCATE store_build_drafts,store_checkout_images,app_calls,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
  research=randomUUID();buildId=randomUUID();hash='f'.repeat(64);const draft=randomUUID(),sess=randomUUID(),search=randomUUID();
  const live=await seedStore(),test=await seedStore({payment_mode:'test'});
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[search,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,$3,'Lampa','l',$4,$5,'https://example.com/l','',30,'Src','{}','P','R','R','N')",
   [research,search,Math.floor(Math.random()*1e9),'pk'+research.slice(0,8),'example.com/'+research.slice(0,8)]);
  // Wybrany dostawca: główny SKU 200 i kolor 201 (oba z własnym zdjęciem w archiwum dostawcy).
  const variants=[{skuId:'200',label:'Czerwony',skuAttr:'14:1',imageUrl:'https://ae.test/200.jpg',offerSalePrice:'10',currency:'PLN',stock:5,saleable:true},
   {skuId:'201',label:'Różowy',skuAttr:'14:2',imageUrl:'https://ae.test/201.jpg',offerSalePrice:'10',currency:'PLN',stock:5,saleable:true}];
  await baza().query("INSERT INTO app_sessions(id,request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,$3,'supplier','t','t','{}','completed')",[sess,randomUUID(),research]);
  const skuPhoto=async(name:string,url:string)=>{const id=randomUUID(),key=`p/${id}.png`;await mkdir(path.join(root,'p'),{recursive:true});const bytes=await product();await writeFile(path.join(root,key),bytes);
   await baza().query("INSERT INTO app_assets(id,product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key,source_url) VALUES($1,$2,$3,'source',$4,'image/png',$5,$6,$7,$8)",[id,research,sess,name,bytes.length,id,key,url]);return id;};
  const main=await skuPhoto('sku-200','https://ae.test/200.jpg');await skuPhoto('sku-201','https://ae.test/201.jpg');
  await baza().query("UPDATE app_sessions SET result=$2::jsonb WHERE id=$1",[sess,JSON.stringify({selected_product:{ready:true,product_id:'100',sku_id:'200',selected_image_asset_id:main,variants}})]);
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','t','1',$4,'awaiting_instruction')",[draft,research,randomUUID(),{source:'ai',product_id:research,market:snapshotMarket('pl-PL','explicit')}]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,candidate_hash,published_hash,server_checks,market_id,sale_stage) VALUES($1,$2,$3,'v','full','ready',$4,$4,'{}','pl-PL','sale')",[buildId,draft,randomUUID(),hash]);
  await baza().query("INSERT INTO autonomous_store_builds(build_id,source,source_product_id,product_id,test_store_id,live_store_id,offer) VALUES($1,'ai',$2,$3,$4,$5,$6::jsonb)",[buildId,research,live.productId,test.storeId,live.storeId,JSON.stringify({live_product_id:'prod_live_1',test_product_id:'prod_test_1'})]);
  const dir=path.join(root,'store-builds',buildId,hash);await mkdir(path.join(dir,'img'),{recursive:true});
  await writeFile(path.join(dir,'img','k201.webp'),PINK_WEBP);
 });
 const stub={generate:vi.fn(async(..._args:any[])=>({bytes:await product(),mimeType:'image/png',model:'gpt-image-2.5-sunburst' as any,usage:null})),review:vi.fn(async(..._args:any[])=>({product_match:true,colour_match:true,clean_background:true,issues:[]}))};
 const row=async(sku:string)=>(await baza().query('SELECT * FROM store_checkout_images WHERE sku_id=$1',[sku])).rows[0];

 it('produkt bez kolorów: packshot gotowy, publiczny plik pod stałym adresem, ustawiony produktom Stripe live i test raz',async()=>{
  expect(await queueCheckoutImages()).toBe(1);expect(await queueCheckoutImages()).toBe(0);
  const r=await row('');expect(r).toMatchObject({status:'pending',source_key:expect.stringMatching(/^checkout-packshot-v1:sku:/)});
  await drainPackshots(stub);
  expect(await row('')).toMatchObject({status:'ready',method:'generated',width:1000,height:1000,last_error:null});
  expect(stub.generate.mock.calls[0][1]).toBe('1:1');expect(stub.generate.mock.calls[0][3]).toBe('gpt-image-2.5-sunburst');
  const res=(await storefront(new Request(`${SHOP}/checkout-image/${r.id}.jpg`,{headers:{host:'shops.packshot.test'}})))!;
  expect(res.status).toBe(200);expect(res.headers.get('content-type')).toBe('image/jpeg');expect(res.headers.get('cache-control')).toContain('immutable');
  expect(await probeSize(Buffer.from(await res.arrayBuffer()))).toEqual({width:1000,height:1000});
  expect((await storefront(new Request(`${SHOP}/checkout-image/${randomUUID()}.jpg`,{headers:{host:'shops.packshot.test'}})))!.status).toBe(404);
  const stripe=fakeStripe(),updates:any[]=[];vi.stubGlobal('fetch',routeFetch({'https://api.stripe.com':(c:any)=>{if(c.method==='POST'&&c.url.includes('/v1/products/')){updates.push({url:c.url,image:c.form.get('images[0]'),key:c.headers.authorization});return Response.json({id:'x'});}return stripe.handler(c);}}).fetch);
  expect(await syncStripeProductImages()).toBe(2);expect(await syncStripeProductImages()).toBe(0);
  expect(updates).toEqual([{url:'https://api.stripe.com/v1/products/prod_live_1',image:`${SHOP}/checkout-image/${r.id}.jpg`,key:'Bearer sk_live_fixture_never_real'},
   {url:'https://api.stripe.com/v1/products/prod_test_1',image:`${SHOP}/checkout-image/${r.id}.jpg`,key:'Bearer sk_test_fixture'}]);
 });

 it('niezaliczona ocena zgodności z SKU ponawia, a po 3 próbach zostaje failed z powodem; packshot bez białego tła nie przechodzi',async()=>{
  await queueCheckoutImages();
  const bad={generate:vi.fn(async(..._args:any[])=>({bytes:await product(),mimeType:'image/png',model:'gpt-image-2.5-sunburst' as any,usage:null})),review:vi.fn(async(..._args:any[])=>({product_match:true,colour_match:false,clean_background:true,issues:['Kolor ciemniejszy niż na zdjęciu SKU']}))};
  const claim=async()=>{await baza().query('UPDATE store_checkout_images SET next_attempt_at=now()');await drainPackshots(bad,1);};
  await claim();expect(await row('')).toMatchObject({status:'pending',attempt_count:1});expect((await row('')).last_error).toContain('Kolor ciemniejszy');
  // Ponowienie dostaje powód poprzedniej nieudanej kontroli w poleceniu dla generatora.
  const prompts=()=>bad.generate.mock.calls.map((c:any[])=>String(c[0]));
  await claim();expect(prompts().at(-1)).toContain('POPRAWKA — poprzednia próba nie przeszła naszej kontroli: Ocena zgodności z SKU: Kolor ciemniejszy');
  await claim();expect(await row('')).toMatchObject({status:'failed',attempt_count:3});
  await baza().query("UPDATE store_checkout_images SET status='pending',attempt_count=0,next_attempt_at=now()");
  const scene={generate:vi.fn(async(..._args:any[])=>({bytes:await image('drawbox=x=0:y=0:w=1024:h=1024:color=0x556B2F@1:t=fill'),mimeType:'image/png',model:'gpt-image-2.5-sunburst' as any,usage:null})),review:vi.fn(async(..._args:any[])=>({product_match:true,colour_match:true,clean_background:true,issues:[]}))};
  await drainPackshots(scene,1);expect((await row('')).last_error).toContain('Tło przy krawędziach nie jest białe');expect(scene.review).not.toHaveBeenCalled();
 });

 it('produkt z kolorami: packshot na kolor ze zdjęcia SKU i zdjęcia koloru ze sklepu; kasa dostaje packshot, a kolor bez niego — zdjęcie ze sklepu',async()=>{
  const dir=path.join(root,'store-builds',buildId,hash);
  await writeFile(path.join(dir,'product-variants.json'),JSON.stringify({label:'Kolor',options:[{sku_id:'200',name:'Czerwony'},{sku_id:'201',name:'Różowy',image:'img/k201.webp'}]}));
  await baza().query("INSERT INTO product_color_choices(product_id,offer_product_id,main_sku_id,sku_ids) VALUES($1,'100','200','[\"200\",\"201\"]'::jsonb)",[research]);
  expect(await checkoutLineImages(buildId,hash,'https://sklep.example/')).toEqual({'201':'https://sklep.example/img/k201.webp'});
  await queueCheckoutImages();
  const rows=(await baza().query('SELECT sku_id,review FROM store_checkout_images ORDER BY sku_id')).rows;
  expect(rows.map((r:any)=>r.sku_id)).toEqual(['200','201']);
  // Źródła: zdjęcie SKU z archiwum dostawcy każdego koloru, a dla koloru ze zdjęciem w sklepie także ono.
  expect(rows[0].review.source).toMatchObject({sku_asset_id:expect.any(String),bundle_image:null,label:'Czerwony'});
  expect(rows[1].review.source).toMatchObject({sku_asset_id:expect.any(String),bundle_image:path.join('store-builds',buildId,hash,'img','k201.webp'),label:'Różowy'});
  await drainPackshots(stub,6);
  const ready=await row('201');expect(ready.status).toBe('ready');
  // Generator dostał zdjęcie ze sklepu jako referencję koloru.
  const call=stub.generate.mock.calls.find((c:any)=>c[2].some((r:any)=>r.mimeType==='image/webp'));expect(call).toBeTruthy();
  const lines=await checkoutLineImages(buildId,hash,'https://sklep.example/');
  expect(lines).toEqual({'200':`${SHOP}/checkout-image/${(await row('200')).id}.jpg`,'201':`${SHOP}/checkout-image/${ready.id}.jpg`});
  // Krok workera: wszystko już zlecone i gotowe — nic nowego.
  expect(await checkoutImagesTick(stub)).toMatchObject({queued:0,counts:{ready:2}});
  // Gotowy packshot produktu bez kolorów (sku_id='') nie trafia do linii koszyka (kasa przyjmuje tylko numery SKU).
  await baza().query("INSERT INTO store_checkout_images(product_id,sku_id,source_key,status) VALUES($1,'','x','ready')",[research]);
  expect(Object.keys(await checkoutLineImages(buildId,hash,'https://sklep.example/')).sort()).toEqual(['200','201']);
  // Wersja bez kolorów: brak zdjęć linii.
  await rm(path.join(dir,'product-variants.json'));expect(await checkoutLineImages(buildId,hash,'https://sklep.example/')).toEqual({});
 });
});
