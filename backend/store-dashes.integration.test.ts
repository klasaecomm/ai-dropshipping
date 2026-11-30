// Nazwy ofert sprzed zasady myślników na PostgreSQL: commerce dostaje zwykły „-”, zapis budowy też, raz.
// Atrapa commerce zamiast Stripe — zmianę nazwy w Stripe i sklepach sprawdzają testy nazwy produktu (store-product-name).
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {CommerceError} from './commerce-stripe';

const calls:any[]=[];let refuse=new Set<string>();
vi.mock('./store-runtime',async(orig)=>({...(await orig() as object),
 buildContext:async()=>({spec:{product_snapshot:{brand:{name:'softwren'}}}}),
 commerce:async(body:any)=>{calls.push(body);if(refuse.has(body.build_id))throw new CommerceError('Brak oferty');return {offer:{name:body.name},changed:true};}}));
const {cleanDashedOfferNames}=await import('./store-product-name-tick');

describe.skipIf(!process.env.TEST_DATABASE_URL)('nazwy ofert bez długich myślników',()=>{
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 afterAll(async()=>{await closeDb();});
 beforeEach(async()=>{calls.length=0;refuse=new Set();await baza().query('TRUNCATE store_build_drafts CASCADE');});
 async function run(offer:Record<string,unknown>,extra:Record<string,unknown>={}){
  const id=randomUUID(),draft=randomUUID();
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','t','1','{}','awaiting_instruction')",[draft,randomUUID(),randomUUID()]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,status,offer) VALUES($1,$2,$3,'v','ready',$4)",[id,draft,randomUUID(),{offer,commerce:{ok:true},...extra}]);
  return id;
 }
 const offerOf=async(id:string)=>(await baza().query('SELECT offer FROM store_build_runs WHERE id=$1',[id])).rows[0].offer;

 it('„marka — nazwa” i nazwa ze strony z „–” → zwykły „-” w commerce i w zapisie; czyste i odrzucone nie wracają',async()=>{
  const old=await run({name:'softwren — Bajkowy szlafrok – z kapturem'});
  const named=await run({name:'Wavio — Słuchawka',product_name:'Słuchawka 2–3 tryby'},{product_name:{name:'Słuchawka 2–3 tryby',source:'page',hash:'h'}});
  const plain=await run({name:'Brisa - Szczotka',product_name:'Szczotka'});
  const refused=await run({name:'Pufcio — Gąbki'});refuse.add(refused);
  expect((await cleanDashedOfferNames()).sort()).toEqual([old,named].sort());
  expect(calls.find(c=>c.build_id===old)).toEqual({action:'name',build_id:old,name:'softwren - Bajkowy szlafrok - z kapturem',product_name:'Bajkowy szlafrok - z kapturem'});
  expect((await offerOf(old)).offer).toMatchObject({name:'softwren - Bajkowy szlafrok - z kapturem',product_name:'Bajkowy szlafrok - z kapturem'});
  expect(await offerOf(named)).toMatchObject({offer:{name:'Wavio - Słuchawka',product_name:'Słuchawka 2-3 tryby'},product_name:{name:'Słuchawka 2-3 tryby',source:'page',hash:'h'}});
  expect(calls.some(c=>c.build_id===plain)).toBe(false);
  expect(await offerOf(refused)).toMatchObject({offer:{name:'Pufcio — Gąbki'},dashes_problem:'Brak oferty'});
  calls.length=0;
  expect(await cleanDashedOfferNames()).toEqual([]);expect(calls).toEqual([]);
 });
});
