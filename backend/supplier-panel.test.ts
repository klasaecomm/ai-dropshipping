import {beforeEach,it,expect,vi} from 'vitest';
const {query,rates}=vi.hoisted(()=>({query:vi.fn(),rates:vi.fn()}));
vi.mock('./db',()=>({baza:()=>({query})}));
vi.mock('./store-pricing',()=>({nbpRates:rates}));
import {supplierCostsPln,supplierPanel,supplierWithShipping} from './supplier-panel';
const fx={effective_date:'2026-10-28',rates:{PLN:1,USD:4,CNY:0.5}};
const sp={ready:true,product_id:'123',sku_id:'456',price:35.00,currency:'USD',shipping_cost:90.00,shipping_currency:'CNY',shipping_service:'paid'};
const options=[{serviceName:'free',freightAmount:0,freightCurrency:'USD',estimatedDeliveryTime:'55-70day'},{serviceName:'paid',freightAmount:90.00,freightCurrency:'CNY',estimatedDeliveryTime:'8-13day'}];
beforeEach(()=>{query.mockReset();rates.mockReset();rates.mockResolvedValue(fx)});
it('przelicza produkt USD i przesyłkę CNY osobno, zapisując sumę w groszach PLN',()=>{
 expect(supplierCostsPln(sp,fx)).toMatchObject({product:14000,shipping:4500,total:18500,currency:'PLN',effective_date:fx.effective_date});
 expect(supplierCostsPln({...sp,shipping_cost:0,shipping_currency:'???'},fx).shipping).toBe(0);
 expect(()=>supplierCostsPln({...sp,price:null},fx)).toThrow('Brak potwierdzonej');
 expect(()=>supplierCostsPln({...sp,currency:'XXX'},fx)).toThrow('Brak kursu');
});
it('odtwarza starsze opcje z zapisanego wywołania tego samego SKU, bez podmiany wybranej usługi',async()=>{
 query.mockResolvedValue({rows:[{result:{data:{options}}}]});
 const repaired=await supplierWithShipping('s1',sp);
 expect(repaired).toMatchObject({...sp,shipping_all:options,shipping_choice_needed:true});
 expect(query.mock.calls[0][1]).toEqual(['s1','123','456']);
 const chosen=await supplierWithShipping('s1',{...sp,shipping_choice:{service:'free'}});
 expect(chosen.shipping_choice_needed).toBe(false);
});
it('zapisuje wycenę PLN i pełną listę bez zmiany kwot źródłowych; chroni przed równoległą zmianą oferty',async()=>{
 query.mockImplementation(async(sql:string)=>sql.startsWith('SELECT id')?{rows:[{id:'s1',result:{selected_product:sp}}]}:sql.startsWith('SELECT result')?{rows:[{result:{data:options}}]}:{rowCount:1});
 const view=await supplierPanel('p1');
 expect(view.product).toMatchObject({...sp,costs_pln:{total:18500},shipping_all:options});
 const update=query.mock.calls.find(c=>c[0].startsWith('UPDATE'))!;
 expect(update[0]).toContain("result->'selected_product'=$3::jsonb");
 expect(JSON.parse(update[1][2])).toEqual(sp);
 query.mockImplementation(async(sql:string)=>sql.startsWith('SELECT id')?{rows:[{id:'s1',result:{selected_product:sp}}]}:sql.startsWith('SELECT result')?{rows:[]}:{rowCount:0});
 expect(await supplierPanel('p1')).toMatchObject({product:null,error:expect.stringContaining('zmieniła')});
});
it('przy niedostępnym NBP nie podaje USD jako złotych ani zera, zachowuje opcje dostawy',async()=>{
 rates.mockRejectedValue(new Error('Oczekiwanie na kurs NBP'));
 query.mockImplementation(async(sql:string)=>sql.startsWith('SELECT id')?{rows:[{id:'s1',result:{selected_product:{...sp,shipping_all:options}}}]}:{rowCount:1});
 expect(await supplierPanel('p1')).toMatchObject({product:{costs_pln:null,shipping_all:options},error:'Oczekiwanie na kurs NBP'});
});
