// Nazwa produktu w kasie i mailach ze sklepu rynku na prawdziwym PostgreSQL z atrapą Stripe:
// wersje sklepów sprzed zmiany dostają nazwę ze swojej strony, a budowa zablokowana na roboczej nazwie z panelu rusza raz sama.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {baza,closeDb} from './db';
import {builderCommerce} from './commerce-builder';
import {retryCheckoutNameBlock,settleProductNames} from './store-product-name-tick';
import {buildContext} from './store-runtime';
import {commerceDb,resetCommerce,commerceEnv,routeFetch,fakeStripe,BFF} from './test-fixtures/commerce';
import {snapshotMarket} from '../shared/markets';

const WORKING='koc z rękawem i podgrzewaniem dla dużych';
const CZ=snapshotMarket('cs-CZ','explicit'),PL=snapshotMarket('pl-PL','legacy');
const CZ_OFFER={id:CZ.id,country:CZ.country,currency:CZ.currency,content_locale:CZ.content_locale,language:CZ.language,stripe_locale:CZ.stripe_locale,profile_version:CZ.profile_version};
const BLOCK='Wersja cs-CZ: kasa Stripe i mail potwierdzenia pokazują polską nazwę produktu „koc z rękawem i podgrzewaniem dla dużych” (commerce_status.offer.name = „softwren — koc z rękawem i podgrzewaniem dla dużych”). Nazwa pochodzi z rekordu produktu w panelu/backendzie, nie z plików paczki; agent nie ma narzędzia, by ją zmienić.';
const page=(lang:string,title:string)=>`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${title}</title><meta property="og:title" content="${title}"></head><body></body></html>`;

describe.skipIf(!process.env.TEST_DATABASE_URL)('nazwa produktu ze sklepu rynku — wersje sprzed zmiany i wznowienie blokady',()=>{
 let root:string,stripe:ReturnType<typeof fakeStripe>;
 beforeAll(async()=>{await commerceDb();root=await mkdtemp(path.join(os.tmpdir(),'store-product-name-'));});
 afterAll(async()=>{await closeDb();await rm(root,{recursive:true,force:true});});
 beforeEach(async()=>{
  await resetCommerce();await baza().query('TRUNCATE store_build_drafts CASCADE');
  commerceEnv(vi);vi.stubEnv('COMMERCE_BACKEND','local');vi.stubEnv('ASSET_DIR',root);stripe=fakeStripe();
  vi.stubGlobal('fetch',routeFetch({'https://api.stripe.com':stripe.handler,[`${BFF}/`]:()=>Response.json({localProductId:'x',sources:[]})}).fetch);
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});

 /** Pełna budowa sprzedaży z ofertą w commerce (produkt Stripe test pod roboczą nazwą) i wersją strony o podanym tytule. */
 async function build(o:{market:typeof CZ;title?:string;status?:string;error?:string|null;revision?:number;draft?:string;hash?:string}){
  const id=randomUUID(),draft=o.draft??randomUUID(),hash=o.hash??randomUUID().replaceAll('-','').padEnd(64,'0'),foreign=o.market.id!=='pl-PL';
  const spec={source:'main',product_id:randomUUID(),template:{},product_snapshot:{product:{name:WORKING},brand:{name:'softwren'},assets:[]},...(foreign?{market:o.market}:{})};
  if(!o.draft)await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'main',$2,$3,'h','t','1',$4,'awaiting_instruction')",[draft,randomUUID(),randomUUID(),spec]);
  await builderCommerce({action:'prepare',build_id:id,source:'ai',source_product_id:randomUUID(),snapshot:{product:{name:WORKING}},...(foreign?{market:CZ_OFFER}:{})});
  const offer={name:`softwren — ${WORKING}`,unit_amount:139900,regular_amount:174900,currency:foreign?'czk':'pln',cogs_amount:30000,shipping_amount:0,shipping_countries:[o.market.country],merchant:{name:'KLASA'},...(foreign?{market:CZ_OFFER}:{})};
  const commerce=await builderCommerce({action:'offer',build_id:id,offer});
  await baza().query(`INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,sale_stage,revision,sale_revision,candidate_hash,error,offer)
   VALUES($1,$2,$3,'v','full',$4,'sale',$5,0,$6,$7,$8)`,[id,draft,randomUUID(),o.status??'awaiting_publish',o.revision??1,hash,o.error??null,{pricing:{unit_amount:139900,regular_amount:174900,currency:foreign?'CZK':'PLN',discount_pct:20,formula:'test'},offer,commerce}]);
  if(o.title!==undefined){const dir=path.join(root,'store-builds',id,hash);await mkdir(dir,{recursive:true});await writeFile(path.join(dir,'index.html'),page(o.market.language,o.title));}
  return {id,draft,hash};
 }
 const run=async(id:string)=>(await baza().query('SELECT * FROM store_build_runs WHERE id=$1',[id])).rows[0];
 const stores=async(id:string)=>(await baza().query("SELECT autonomous_offer->>'name' AS name,autonomous_offer->>'product_name' AS product FROM stores WHERE autonomous_build_id=$1 ORDER BY payment_mode",[id])).rows;

 it('sklep CZ i PL sprzed zmiany: nazwa z ich strony w ofercie, sklepach i produkcie Stripe; raz na wersję strony',async()=>{
  const cz=await build({market:CZ,title:'softwren – útulná vyhřívaná deka s rukávy'});
  const pl=await build({market:PL,title:'softwren – przytulny podgrzewany koc z rękawami'});
  expect(stripe.state.products.map(p=>p.name)).toEqual([`softwren — ${WORKING}`,`softwren — ${WORKING}`]);
  const out=await settleProductNames();
  expect(out.named.sort()).toEqual([cz.id,pl.id].sort());
  expect((await run(cz.id)).offer).toMatchObject({offer:{name:'softwren - Útulná vyhřívaná deka s rukávy',product_name:'Útulná vyhřívaná deka s rukávy'},product_name:{name:'Útulná vyhřívaná deka s rukávy',source:'page',hash:cz.hash}});
  expect(await stores(cz.id)).toEqual([{name:'softwren - Útulná vyhřívaná deka s rukávy',product:'Útulná vyhřívaná deka s rukávy'},{name:'softwren - Útulná vyhřívaná deka s rukávy',product:'Útulná vyhřívaná deka s rukávy'}]);
  expect((await run(pl.id)).offer.offer.name).toBe('softwren - Przytulny podgrzewany koc z rękawami');
  expect(stripe.state.products.map(p=>p.name).sort()).toEqual(['softwren - Przytulny podgrzewany koc z rękawami','softwren - Útulná vyhřívaná deka s rukávy']);
  expect(stripe.state.products).toHaveLength(2);expect(stripe.state.prices).toHaveLength(2);
  // Narzędzia agenta (configure_offer, get_context.offer) pokazują już linię kasy rynku.
  expect((await buildContext(cz.id)).offer?.product_name).toMatchObject({checkout_line:'softwren - Útulná vyhřívaná deka s rukávy',name:'Útulná vyhřívaná deka s rukávy',source:'page'});
  // Kolejny takt: nic do zrobienia, nic w Stripe.
  const updates=stripe.state.updated.length;
  expect(await settleProductNames()).toEqual({named:[],kept:[]});expect(stripe.state.updated).toHaveLength(updates);
 });

 it('sklep CZ z polskim tytułem: zostaje dotychczasowa nazwa, wersja zapisana z powodem i nie wraca co takt; dzierżawiona budowa czeka',async()=>{
  const bad=await build({market:CZ,title:'softwren – koc z rękawem i podgrzewaniem dla dużych'});
  const leased=await build({market:CZ,title:'softwren – útulná deka'});
  await baza().query("UPDATE store_build_runs SET lease_until=now()+interval '3 minutes' WHERE id=$1",[leased.id]);
  expect(await settleProductNames()).toEqual({named:[],kept:[bad.id]});
  expect((await run(bad.id)).offer).toMatchObject({offer:{name:`softwren — ${WORKING}`},product_name:{hash:bad.hash,problem:expect.stringContaining('polskie litery')}});
  expect(stripe.state.updated).toEqual([]);
  expect(await settleProductNames()).toEqual({named:[],kept:[]});
  await baza().query('UPDATE store_build_runs SET lease_until=NULL WHERE id=$1',[leased.id]);
  expect(await settleProductNames()).toEqual({named:[leased.id],kept:[]});
 });

 it('budowa zablokowana na roboczej nazwie w kasie rusza raz: krok poprawki do przetworzenia, odbiór nie liczy się do limitu',async()=>{
  const cz=await build({market:CZ,title:'softwren – útulná vyhřívaná deka s rukávy',status:'blocked',error:BLOCK,revision:3});
  const step=(id:string,revision:number,state:string,kind='repair')=>baza().query("INSERT INTO store_build_steps(id,build_id,kind,revision,request_key,request_body,srodowisko,gateway_session,srodowisko_run,state) VALUES($1,$2,$3,$4,$5,'{}',true,'work:s','run-1',$6)",[randomUUID(),id,kind,revision,`store:${id}:${kind}:${revision}`,state]);
  await step(cz.id,2,'processed','review');await step(cz.id,3,'succeeded');
  // Inna blokada, krok już przetworzony i szkic z inną aktywną budową — bez zmian.
  const other=await build({market:CZ,status:'blocked',error:'Oczekiwanie na dane sprzedawcy',revision:1});await step(other.id,1,'succeeded');
  const done=await build({market:CZ,status:'blocked',error:BLOCK,revision:2});await step(done.id,2,'processed');
  const busy=await build({market:CZ,status:'blocked',error:BLOCK,revision:1});await step(busy.id,1,'succeeded');
  await build({market:CZ,status:'reviewing',draft:busy.draft});
  expect(await retryCheckoutNameBlock()).toEqual([cz.id]);
  expect(await run(cz.id)).toMatchObject({status:'repairing',error:null,revision:3,sale_revision:1,commerce:{product_name_retry:expect.any(String)}});
  for(const b of [other,done,busy])expect((await run(b.id)).status).toBe('blocked');
  // Jednorazowo: ta sama blokada drugi raz nie wznawia budowy.
  await baza().query("UPDATE store_build_runs SET status='blocked',error=$2 WHERE id=$1",[cz.id,BLOCK]);
  expect(await retryCheckoutNameBlock()).toEqual([]);
 });

});
