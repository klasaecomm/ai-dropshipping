import {beforeEach,expect,it,vi} from 'vitest';
const db=vi.hoisted(()=>({query:vi.fn(),release:vi.fn(),connect:vi.fn()}));
vi.mock('./db',()=>({baza:()=>db}));
import {resumeDeliverySetup,confirmCurrentDelivery} from './store-runtime';
const id='b134ea00-5aef-4561-ad9f-c2cfafab3d56',product='a134ea00-5aef-4561-ad9f-c2cfafab3d56';
let row:any,supplier:any,operations:boolean;
beforeEach(()=>{
 row={id,status:'blocked',build_mode:'full',sale_stage:'setup',design_completed_at:'2026-10-21',candidate_hash:'existing-design',revision:4,build_session:'existing-session',error:'Dostawa AliExpress do kraju PL trwa do 18 dni, a zasada sklepu to do 14 dni'};
 supplier={ready:true,operator_confirmed:true,product_id:'1005000000500100',sku_id:'12000000000500090'};operations=false;
 db.query.mockReset();db.release.mockReset();db.connect.mockResolvedValue(db);
 db.query.mockImplementation(async(sql:string,args:any[]=[])=>{
  if(sql.includes('SELECT r.*'))return {rows:[row]};
  if(sql.includes('SELECT 1 FROM store_build_operations'))return {rowCount:operations?1:0,rows:[]};
  if(sql.includes("SELECT result->'selected_product'"))return {rows:[{selected:supplier}]};
  if(sql.startsWith('UPDATE store_build_runs')){row={...row,status:'queued',error:null,offer:{delivery_confirmation:JSON.parse(args[1])}};return {rows:[row]};}
  return {rows:[]};
 });
});
it('oferta dobrana przez agenta też: operatorka potwierdza termin sprawdzony na stronie',async()=>{
 supplier={ready:true,mode:'same_use_replacement',product_id:'1005000000500070',sku_id:'12000000000500120'};
 expect(await resumeDeliverySetup('ai',{build_id:id,product_id:product})).toMatchObject({status:'queued',offer:{delivery_confirmation:{product_id:'1005000000500070',sku_id:'12000000000500120',max_days:14,supplier_mode:'same_use_replacement'}}});
});
it('wznawia ten sam sklep idempotentnie, zachowując rewizję, wygląd i sesję; potwierdzenie jest związane z aktualnym SKU',async()=>{
 const first=await resumeDeliverySetup('ai',{build_id:id,product_id:product});
 expect(first).toMatchObject({id,status:'queued',revision:4,candidate_hash:'existing-design',build_session:'existing-session',offer:{delivery_confirmation:{product_id:supplier.product_id,sku_id:supplier.sku_id,country:'PL',max_days:14,confirmed_by:'operator'}}});
 expect(await resumeDeliverySetup('ai',{build_id:id,product_id:product})).toBe(first);
 expect(db.query.mock.calls.filter(([q])=>String(q).startsWith('UPDATE'))).toHaveLength(1);
 expect(db.query.mock.calls.some(([q])=>String(q).startsWith('INSERT'))).toBe(false);
 expect(db.query.mock.calls.find(([q])=>String(q).includes('SELECT r.*'))?.[1]).toEqual([id,'ai',product]);
});
it('nie wznawia nierozliczonej operacji ani bez gotowej oferty AliExpress',async()=>{
 operations=true;await expect(resumeDeliverySetup('ai',{build_id:id,product_id:product})).rejects.toThrow('rozlicz');
 operations=false;supplier.ready=false;await expect(resumeDeliverySetup('ai',{build_id:id,product_id:product})).rejects.toThrow('gotową ofertę');
 expect(db.query.mock.calls.some(([q])=>String(q).startsWith('UPDATE'))).toBe(false);
});
it('w sprzedaży: potwierdzenie dla bieżącej oferty, gdy sklep stoi na terminie',async()=>{
 row={...row,sale_stage:'sale',error:'Termin dostawy niepotwierdzony dla aktualnego SKU.',execution_state:'succeeded'};
 supplier={ready:true,mode:'operator_choice',product_id:'1005000000500110',sku_id:'12000000000500100'};
 const updates:any[]=[];const base=db.query.getMockImplementation()!;
 db.query.mockImplementation(async(sql:string,args:any[]=[])=>{if(sql.startsWith('UPDATE store_build_runs')){updates.push(JSON.parse(args[1]));return {rowCount:1,rows:[]};}return base(sql,args);});
 expect(await confirmCurrentDelivery('ai',{build_id:id,product_id:product})).toMatchObject({setup:false,candidate_hash:'existing-design',confirmation:{product_id:'1005000000500110',sku_id:'12000000000500100',max_days:14}});
 expect(updates).toHaveLength(1);
 row={...row,error:'Inny błąd'};await expect(confirmCurrentDelivery('ai',{build_id:id,product_id:product})).rejects.toThrow('nie stoi na terminie');
 // Raport o webhooku i źródle („mają dostawać FORCE_SOURCE”) to nie termin dostawy — bez potwierdzenia i płatnej poprawki.
 row={...row,error:'order_webhook / source_preference: zamówienia produktu z jednym źródłem PRIMARY mają dostawać source_preference=FORCE_SOURCE i source_id=34.'};
 await expect(confirmCurrentDelivery('ai',{build_id:id,product_id:product})).rejects.toThrow('nie stoi na terminie');expect(updates).toHaveLength(1);
});
