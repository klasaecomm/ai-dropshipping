// Kolory produktu na prawdziwym PostgreSQL: lista kolorów z panelu, zdjęcia kolorów z AliExpress, kolor albo mix
// w zleceniu kreacji, zdjęcia produktu dla kreacji w tym kolorze i dziedziczenie koloru przez pracę na istniejących kreacjach.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as network from './network';
import {baza,initDb,closeDb} from './db';
import {getAsset,saveAsset} from './assets';
import {createStage} from './workflow';
import {researchProductBasis} from './research-source';
import {productColors,saveProductColors} from './product-colors';
import {productPhotos} from './copy-chain';

// Szum: zdjęcia produktu poniżej 10 kB pipeline kreacji pomija jako miniatury.
const png=(color:string)=>execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=${color}:s=240x240`,'-vf','noise=alls=40:allf=t','-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1']);
const variant=(skuId:string,attr:string,label:string,price=9.63)=>({skuId,skuAttr:attr,label,offerSalePrice:price,currency:'PLN',stock:40,saleable:true,imageUrl:`https://ae-pic.example/${label.toLowerCase()}.jpg`});
let dir:string,product:string,supplier:any,red:string,redGallery:string,generic:string;

describe.skipIf(!process.env.TEST_DATABASE_URL)('kolory produktu w kreacjach',()=>{
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;dir=await mkdtemp(join(tmpdir(),'kolory-'));process.env.ASSET_DIR=dir;await initDb();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE ai_product_search_sessions CASCADE');const sid=randomUUID();product=randomUUID();
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,target,prompt,settings,status) VALUES($1,$2,5,'test','{}','complete')",[sid,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,evidence,problem,reason,risks,next_check) VALUES($1,$2,7,'Fajka','f','f','example.com/f','https://example.com/f','https://example.com/ad',60,'{}','p','r','r','n')",[product,sid]);
  supplier=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,finished_at) VALUES($1,$2,'supplier','t','t','{}','completed',now()) RETURNING *",[randomUUID(),product])).rows[0];
  red=(await saveAsset(product,supplier.id,{bytes:png('red'),name:'red.png',mimeType:'image/png',kind:'source',sourceUrl:'https://ae-pic.example/red.jpg',metadata:{depicted_sku_ids:['1'],other_variant_only:false}})).id;
  redGallery=(await saveAsset(product,supplier.id,{bytes:png('darkred'),name:'red-2.png',mimeType:'image/png',kind:'source',metadata:{depicted_sku_ids:['1'],other_variant_only:false}})).id;
  generic=(await saveAsset(product,supplier.id,{bytes:png('gray'),name:'box.png',mimeType:'image/png',kind:'source',metadata:{depicted_sku_ids:[]}})).id;
  const variants=[variant('1','14:10','Red'),variant('2','14:29','Blue'),variant('3','14:175','Pink'),variant('4','14:366','2 Pcs',19.2)];
  const selected={ready:true,product_id:'1005',sku_id:'1',selected_image_asset_id:red,variant:variants[0],details:{productId:'1005',title:'Fajka',variants},
   assets:[{id:red,metadata:{depicted_sku_ids:['1']}},{id:redGallery,metadata:{depicted_sku_ids:['1']}},{id:generic,metadata:{depicted_sku_ids:[]}}]};
  await baza().query('UPDATE app_sessions SET result=$2 WHERE id=$1',[supplier.id,{selected_product:selected}]);
  const seed=(stage:string,result:any,input:any={})=>baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,$3,'t','t',$4,'completed',$5,now())",[randomUUID(),product,stage,input,result]);
  await seed('research',{summary:'r',documents:{},product_basis:researchProductBasis(selected)},{previous:{supplier:{selected_product:selected}}});
  await seed('brand',{summary:'b',brand_flow:'research_v2',approval:{status:'approved'}});
  const colours:Record<string,string>={blue:'blue',pink:'pink'};
  vi.spyOn(network,'fetchPublic').mockImplementation(async(url:string)=>{const c=colours[url.split('/').pop()!.replace('.jpg','')];
   return {url,bytes:png(c??'black'),mimeType:c?'image/png':'text/html',status:c?200:404,headers:{}};});
 });
 afterEach(()=>{vi.restoreAllMocks();});
 afterAll(async()=>{await closeDb();await rm(dir,{recursive:true,force:true});});
 const sessionOf=async(id:string)=>(await baza().query('SELECT * FROM app_sessions WHERE id=$1',[id])).rows[0];
 const start=(own:any,extra:any={})=>createStage(product,'own',{request_id:randomUUID(),own,...extra});

 it('proponuje kolory, zapis operatora pobiera zdjęcie koloru i opisuje, który SKU pokazuje',async()=>{
  const selected=(await sessionOf(supplier.id)).result.selected_product;
  const proposal=await productColors(product,selected);
  expect(proposal).toMatchObject({source:'suggested',chosen:['1','2','3']});expect(proposal.variants.find(v=>v.sku_id==='4')).toMatchObject({suggested:false,selectable:true});
  const saved=await saveProductColors(product,['2']);
  expect(saved).toMatchObject({source:'operator',chosen:['1','2']});
  const blue=saved.colors.find(c=>c.sku_id==='2')!;expect(blue.image_asset_id).toBeTruthy();
  expect((await getAsset(blue.image_asset_id!,product)).metadata).toMatchObject({depicted_sku_ids:['2'],other_variant_only:true,color_option:true,supplier_sku_ids:['2']});
  expect((await productColors(product,selected)).colors.map(c=>[c.sku_id,!!c.image_asset_id])).toEqual([['1',true],['2',true]]);
  await expect(saveProductColors(product,['9'])).rejects.toThrow('dostępne warianty');
 });

 it('kreacja w innym kolorze: zlecenie zapisuje kolor, zdjęcia produktu pokazują tylko ten kolor; kolor główny niczego nie zmienia',async()=>{
  await saveProductColors(product,['2']);
  const main=await start({job:'concepts',source:'research',count:1},{variant:{sku_ids:['1']}});
  expect((await sessionOf(main.id)).input.options.creative_variant).toBeUndefined();
  await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[main.id]);
  const blue=await start({job:'concepts',source:'research',count:1},{variant:{sku_ids:['2']}});
  const s=await sessionOf(blue.id);const v=s.input.options.creative_variant;
  expect(v).toMatchObject({mode:'single',sku_ids:['2'],labels:['Blue'],offer_product_id:'1005',main_sku_id:'1'});
  // Research i jego aktualność liczą się dalej z głównego SKU.
  expect(s.input.previous.supplier.selected_product.sku_id).toBe('1');
  const photos=await productPhotos(s,{assetInfo:(id:string,p:string)=>getAsset(id,p)});
  expect(photos).toEqual([v.image_asset_id,generic]);
  await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[blue.id]);
  await expect(start({job:'concepts',source:'research',count:1},{variant:{sku_ids:['3']}})).rejects.toThrow('Tego koloru nie ma na liście');
 });

 it('mix kolorów to plansza tylko dla zdjęć; film w mixie jest odrzucany, a praca na kreacji dziedziczy jej kolor',async()=>{
  const mix=await start({job:'concepts',source:'research',count:2},{variant:{sku_ids:['1','3']}});
  const s=await sessionOf(mix.id);const v=s.input.options.creative_variant;
  expect(v).toMatchObject({mode:'mix',sku_ids:['1','3'],labels:['Red','Pink']});expect(v.image_asset_ids[0]).toBe(red);
  const board=await getAsset(v.image_asset_id,product);expect(board).toMatchObject({mime_type:'image/png',metadata:{purpose:'color_board',sku_ids:['1','3']}});
  const photos=await productPhotos(s,{assetInfo:(id:string,p:string)=>getAsset(id,p)});
  expect(photos).toEqual([v.image_asset_id,red,redGallery,generic]);
  await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[mix.id]);
  await expect(start({job:'film',count:1},{variant:{sku_ids:['1','3']}})).rejects.toThrow('Mix kolorów działa przy zdjęciach');
  const concept=(await baza().query("INSERT INTO own_concepts(product_id,session_id,numer,source) VALUES($1,$2,1,'research') RETURNING id",[product,mix.id])).rows[0].id;
  const creative=(await baza().query("INSERT INTO own_creatives(product_id,concept_id,session_id,numer,status) VALUES($1,$2,$3,1,'done') RETURNING id",[product,concept,mix.id])).rows[0].id;
  const again=await start({job:'variations',creative_id:creative,count:2});
  expect((await sessionOf(again.id)).input.options.creative_variant).toMatchObject({mode:'mix',sku_ids:['1','3']});
  await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[again.id]);
  const plain=(await baza().query("INSERT INTO own_concepts(product_id,session_id,numer,source) VALUES($1,NULL,2,'research') RETURNING id",[product])).rows[0].id;
  const other=await start({job:'concepts',source:'research',count:1});await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[other.id]);
  await baza().query('UPDATE own_concepts SET session_id=$2 WHERE id=$1',[plain,other.id]);
  const second=(await baza().query("INSERT INTO own_creatives(product_id,concept_id,session_id,numer,status) VALUES($1,$2,$3,2,'done') RETURNING id",[product,plain,other.id])).rows[0].id;
  await expect(start({job:'regenerate',creative_ids:[creative,second]})).rejects.toThrow('różne kolory produktu');
 });
});
