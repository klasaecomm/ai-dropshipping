import {beforeAll,beforeEach,afterEach,afterAll,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {baza,initDb,closeDb} from './db';
import {getAsset,saveAsset} from './assets';
import * as provider from './image-provider';
// Karta budowy produktu: budowa z atrapą modelu, doklejanie do zdjęć.
const fleet=vi.hoisted(()=>({pytanie:vi.fn()}));
vi.mock('./fleet',async(importOriginal)=>({...(await importOriginal<typeof import('./fleet')>()),pytanie:fleet.pytanie}));
import {ANATOMY_VERSION,anatomyText,anatomyTick,anatomyView,ensureProductAnatomy,readyAnatomy} from './product-anatomy';
import {executeMediaTool} from './media-tools';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAX0lEQVR4nO3PQQkAMAzAwBXmX/NE7HEUcgqSOctdHfCrAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAe0BIWgA/qEN6VwAAAAASUVORK5CYII=','base64');
const CARD={product:'Folding desk lamp with a round head',parts:[{name:'touch strip with − and + marks',location:'top face of the head, facing the user',evidence:[1]},{name:'LED panel',location:'underside of the head',evidence:[1]}],
 connections:[{item:'braided power cable',from:'back of the base, just below the hinge',to:'loose end with a flat USB-C plug in the wall adapter',evidence:[2,3]}],
 in_use:'Standing on the desk; the cable runs from the back of the base and its plug sits in the adapter. The head never touches the desk.',storage:'Arm folded flat against the base.',
 kit:[{item:'wall adapter',count:1}],never:['cable coming out of the head like a cord pendant','a second plug'],usage_images:[2],uncertain:[]};
describe.skipIf(!process.env.TEST_DATABASE_URL)('karta budowy produktu — PostgreSQL i atrapa modelu',()=>{
 let root:string,product:string,supplier:string,photos:string[],video:string;
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();root=await mkdtemp(path.join(os.tmpdir(),'anatomy-'));});
 beforeEach(async()=>{
  await baza().query('TRUNCATE store_build_drafts,app_sessions,ai_product_search_sessions,product_anatomy CASCADE');
  vi.stubEnv('ASSET_DIR',root);vi.stubEnv('PRODUCT_ANATOMY','on');vi.stubEnv('APP_SESSION_SECRET','sekret-testu');
  fleet.pytanie.mockReset();fleet.pytanie.mockResolvedValue({dane:CARD,odpowiedz:null,przebieg:'q1',sesja:'q1',kosztUsd:null});
  product=randomUUID();const search=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'test','{}')",[search,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,evidence,problem,reason,risks,next_check) VALUES($1::uuid,$2,$3,'Lampka','test',$1::text,$1::text,'https://original.test/product','https://original.test/ad',90,'{}','p','r','r','n')",[product,search,Date.now()]);
  supplier=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'supplier','test','test','{}','completed') RETURNING id",[randomUUID(),product])).rows[0].id;
  photos=[(await saveAsset(product,supplier,{bytes:png,name:'sku-1.png',mimeType:'image/png',kind:'source'})).id,(await saveAsset(product,supplier,{bytes:Buffer.concat([png,Buffer.from([0])]),name:'sku-2.png',mimeType:'image/png',kind:'source'})).id];
  // Oferta z 14 zdjęciami: pytanie mieści się w limicie środowiska (16 obrazów).
  for(let i=3;i<=14;i++)photos.push((await saveAsset(product,supplier,{bytes:Buffer.concat([png,Buffer.from([i])]),name:`sku-${i}.png`,mimeType:'image/png',kind:'source'})).id);
  const file=path.join(root,'film.mp4');
  execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc=size=64x64:rate=10:duration=2','-c:v','libx264','-pix_fmt','yuv420p',file]);
  video=(await saveAsset(product,supplier,{bytes:await readFile(file),name:'sku-8.mp4',mimeType:'video/mp4',kind:'source'})).id;
  const selected={ready:true,product_id:'1005',sku_id:'12000',selected_image_asset_id:photos[1],assets:[...photos.map(id=>({id,mime_type:'image/png'})),{id:video,mime_type:'video/mp4'}],details:{title:'Desk lamp',properties:[{name:'Cable',value:'150 cm'}]}};
  await baza().query('UPDATE app_sessions SET result=$2 WHERE id=$1',[supplier,{selected_product:selected}]);
 });
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();});
 afterAll(async()=>{await closeDb();await rm(root,{recursive:true,force:true});});

 it('spisuje budowę ze zdjęć oferty i klatek filmu dostawcy, raz na SKU',async()=>{
  const card=(await ensureProductAnatomy(product))!;
  expect(fleet.pytanie).toHaveBeenCalledTimes(1);
  const [ask]=fleet.pytanie.mock.calls[0];
  expect(ask.images).toHaveLength(16);expect(ask.images.every((i:any)=>i.url.includes(`/api/stage/${supplier}/asset/`))).toBe(true);
  expect(ask.images[0].url).toContain(photos[1]);
  expect(ask.prompt).toContain('1. selected variant photo');expect(ask.prompt).toContain('2. frame of the supplier video at');expect(ask.prompt).toContain('16. offer photo');expect(ask.prompt).not.toContain('17.');
  expect(ask.schema.required).toContain('connections');expect(ask.instructions).toContain('skąd dokładnie wychodzą przewody');
  const frames=(await baza().query("SELECT id FROM app_assets WHERE product_id=$1 AND metadata->>'purpose'='video_frame'",[product])).rows;
  expect(frames).toHaveLength(6);
  expect(card.usage_reference_asset_ids).toEqual([ask.images[1].url.match(/asset\/([0-9a-f-]{36})/)[1]]);
  expect(card.connections[0].evidence).toEqual([2,3]);
  expect(anatomyText(card)).toContain('Connections: braided power cable: from back of the base, just below the hinge to loose end with a flat USB-C plug');
  expect(anatomyText(card)).toContain('Never draw: cable coming out of the head like a cord pendant; a second plug');
  // Część schowana na zdjęciu referencji nie dochodzi do tej samej części w użyciu — wszędzie, gdzie idzie karta.
  expect(anatomyText(card)).toContain('appears exactly once, either where it is in use or where it is stored');
  // Gotowa karta: bez drugiego pytania; widok w panelu.
  expect(await ensureProductAnatomy(product)).toEqual(card);expect(fleet.pytanie).toHaveBeenCalledTimes(1);
  expect(await readyAnatomy(product)).toEqual(card);expect(await anatomyView(product)).toMatchObject({state:'ready',card});
  expect(card.version).toBe(ANATOMY_VERSION);expect((fleet.pytanie.mock.calls[0][0] as any).instructions).toContain('KTÓRE MIEJSCE tej ściany');
  // Karta starszej wersji polecenia powstaje od nowa.
  await baza().query("UPDATE product_anatomy SET card=jsonb_set(card,'{version}','1')");
  expect(await anatomyView(product)).toMatchObject({state:'pending'});expect(await readyAnatomy(product)).toBeNull();
  await ensureProductAnatomy(product);expect(fleet.pytanie).toHaveBeenCalledTimes(2);expect((await readyAnatomy(product))!.version).toBe(ANATOMY_VERSION);
  // Nowa karta (np. po zmianie SKU) korzysta z zapisanych klatek filmu.
  await baza().query('DELETE FROM product_anatomy');await ensureProductAnatomy(product);expect(fleet.pytanie).toHaveBeenCalledTimes(3);
  expect((await baza().query("SELECT count(*)::int AS n FROM app_assets WHERE product_id=$1 AND metadata->>'purpose'='video_frame'",[product])).rows[0].n).toBe(6);
 });

 it('niepełna odpowiedź modelu: karta nie powstaje, panel pokazuje błąd; produkt bez SKU i wyłącznik nie budują',async()=>{
  fleet.pytanie.mockResolvedValue({dane:{product:'x'},odpowiedz:null,przebieg:'q',sesja:'q',kosztUsd:null});
  await expect(ensureProductAnatomy(product)).rejects.toThrow('Karta budowy produktu');
  expect(await anatomyView(product)).toMatchObject({state:'failed'});expect(await readyAnatomy(product)).toBeNull();
  expect(await ensureProductAnatomy(randomUUID())).toBeNull();
  expect((await anatomyView(product)).error).toContain('parts');
  // Rozwlekły wynik (za długie teksty, za dużo pozycji) przycinamy zamiast odrzucać.
  await baza().query('DELETE FROM product_anatomy');
  fleet.pytanie.mockResolvedValue({dane:{...CARD,in_use:'x'.repeat(2000),never:Array.from({length:20},(_,i)=>`mistake ${i}`),parts:[{...CARD.parts[0],evidence:[1,2,0,99,'a']}],uncertain:null},odpowiedz:null,przebieg:'q',sesja:'q',kosztUsd:null});
  const card=(await ensureProductAnatomy(product))!;
  expect(card.in_use).toHaveLength(800);expect(card.never).toHaveLength(12);expect(card.parts[0].evidence).toEqual([1,2]);expect(card.uncertain).toEqual([]);
  vi.stubEnv('PRODUCT_ANATOMY','off');expect(await ensureProductAnatomy(product)).toBeNull();
 });

 it('krok workera robi kartę dla produktu po researchu',async()=>{
  expect(await anatomyView(product)).toMatchObject({state:'pending'});
  await anatomyTick();expect(fleet.pytanie).not.toHaveBeenCalled();
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'research','t','t','{}','completed')",[randomUUID(),product]);
  await anatomyTick();expect(fleet.pytanie).toHaveBeenCalledTimes(1);expect(await anatomyView(product)).toMatchObject({state:'ready'});
  await anatomyTick();expect(fleet.pytanie).toHaveBeenCalledTimes(1);
 });

 it('kreacja dostaje kartę przed briefem autora i zdjęcie w użyciu jako ostatnią referencję',async()=>{
  const spy=vi.spyOn(provider,'generateProviderImage').mockResolvedValue({bytes:png,mimeType:'image/png',model:provider.PRODUCT_IMAGE_MODEL,usage:null});
  const ctx:any={sessionId:supplier,productId:product,callId:randomUUID(),checkpoint:async()=>{},market:null,
   getAsset:(id:string)=>getAsset(id,product),saveAsset:(input:any)=>saveAsset(product,supplier,input)};
  const out=await executeMediaTool('generate_image',{prompt:'A woman reading at a desk in the evening, the lamp switched on.',name:'reklama',reference_asset_ids:[photos[1]],aspect_ratio:'1:1',purpose:'creative'},ctx);
  const [prompt,,refs]=spy.mock.calls[0] as any[];
  expect(prompt).toContain('PRODUCT ANATOMY');expect(prompt.indexOf('PRODUCT ANATOMY')).toBeLessThan(prompt.indexOf('A woman reading'));
  expect(prompt).toContain('The last attached reference image (2) shows the real product in use');expect(refs).toHaveLength(2);
  expect(out.assets[0].metadata).toMatchObject({product_anatomy:true});expect(out.assets[0].metadata.reference_asset_ids).toHaveLength(2);
  // Logo nie dostaje karty produktu.
  await executeMediaTool('generate_image',{prompt:'Minimal mark for the brand Wandrell, two colours.',name:'logo',reference_asset_ids:[],aspect_ratio:'1:1',purpose:'logo'},ctx);
  expect((spy.mock.calls[1] as any[])[0]).not.toContain('PRODUCT ANATOMY');
 });
});
