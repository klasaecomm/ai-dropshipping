import {expect,it} from 'vitest';
import {mergeProposals,supplierProposals} from './workflow';

// Kilka najlepszych ofert zawsze, wybrana oznaczona, jedna „polecana przez agenta”; po „Biorę tę ofertę”
// poprzednia lista zostaje z nowym znacznikiem wybranej.
const offer=(id:string,sku:string,extra:any={})=>({url:`https://www.aliexpress.com/item/${id}.html`,product_id:id,sku_id:sku,exact_match:true,
 source_evidence:{variant:{offerSalePrice:10,currency:'PLN',label:'C'}},usable_shipping:[{serviceName:'S',freightAmount:5,freightCurrency:'PLN',estimatedDeliveryTime:'8-12day'}],reputation:{orders:0},...extra});
const toPln=(v:unknown)=>Number(v);
it('marks the selected and the agent-recommended offer and lists them first',()=>{
 const list=[offer('1005000000000001','11',{reputation:{orders:900}}),offer('1005000000000002','22'),offer('1005000000000003','33')];
 const out=supplierProposals(list,[],true,toPln,{recommended:'1005000000000003',selected:{product_id:'1005000000000002',sku_id:'22'}});
 expect(out.map(p=>[p.product_id,p.selected,p.recommended])).toEqual([['1005000000000002',true,false],['1005000000000003',false,true],['1005000000000001',false,false]]);
 expect(out[0]).toMatchObject({total_pln:15,variant:'C',delivery:{time:'8-12day'}});
 // Inny SKU tej samej aukcji nie jest wybraną ofertą.
 expect(supplierProposals([offer('1005000000000002','99')],[],true,toPln,{selected:{product_id:'1005000000000002',sku_id:'22'}})[0].selected).toBe(false);
});
it('keeps the previous offers after the operator takes another one',()=>{
 const prior=[{product_id:'1',sku_id:'11',selected:true,recommended:true},{product_id:'2',sku_id:'22',selected:false,recommended:false},{product_id:'3',sku_id:'33',selected:false,recommended:false}];
 const fresh=[{product_id:'2',sku_id:'22',selected:true,recommended:false,total_pln:90}];
 const merged=mergeProposals(prior,fresh,{product_id:'2',sku_id:'22'});
 expect(merged.map(p=>[p.product_id,p.selected,p.recommended])).toEqual([['2',true,false],['1',false,true],['3',false,false]]);
 expect(merged[0].total_pln).toBe(90);
});
