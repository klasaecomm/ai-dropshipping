// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {it,expect,vi} from 'vitest';
import {ProductWorkspace} from './components/visual-product-workspace';
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
it('pokazuje dostawy starszej oferty i wszystkie ceny w PLN; zatwierdzenie wysyła wybraną usługę',async()=>{
 const node=document.createElement('div');document.body.append(node);const root=createRoot(node);
 const options=[{serviceName:'free',freightAmount:0,freightCurrency:'USD',estimatedDeliveryTime:'55-70day'},{serviceName:'paid',freightAmount:90.00,freightCurrency:'CNY',estimatedDeliveryTime:'8-13day'}];
 const legacy={ready:true,product_id:'123',sku_id:'456',price:35.00,currency:'USD',shipping_cost:90.00,shipping_currency:'CNY',shipping_service:'paid',details:{title:'Szlafrok'}};
 const costs={currency:'PLN',product:14000,shipping:4500,total:18500,effective_date:'2026-10-28',rates:{PLN:1,USD:4,CNY:0.5}};
 const supplier={name:'Szlafrok',url:'https://aliexpress.com/item/123',exact_match:true,operator_confirmed:true,sku_id:'456',source_evidence:{variant:{offerSalePrice:35.00,currency:'USD'},shipping_options:options}};
 const result={selected_product:legacy,suppliers:[supplier]};
 const fetch=vi.spyOn(globalThis,'fetch').mockImplementation(async(input,init)=>{
  const url=String(input);
  if(url.endsWith('/supplier/view'))return Response.json({product:{...legacy,shipping_all:options,shipping_choice_needed:true,costs_pln:costs}});
  if(url.endsWith('/supplier/shipping'))return Response.json({shipping_service:JSON.parse(String(init?.body)).service});
  if(url.includes('/sessions/'))return Response.json({session:{id:'s1',stage:'supplier',status:'completed',result},calls:[],assets:[]});
  if(url.endsWith('/colors'))return Response.json({variants:[{sku_id:'456',label:'Żółty',price:35.00,currency:'USD',main:true},{sku_id:'789',label:'Zielony',price:35.00,currency:'USD'}],chosen:['456'],colors:[],source:'suggested'});
  return Response.json({product:{id:'p1',name:'Szlafrok'},stages:[{key:'supplier',session_id:'s1',status:'completed',result}],sessions:[],assets:[]});
 });
 try{
  await act(async()=>{root.render(<ProductWorkspace id="p1" initialTab="supplier" onBack={()=>{}}/>);await new Promise(r=>setTimeout(r,0));});
  const text=node.textContent!.replace(/\s/g,' ');
  expect(text).toContain('185,00 zł');expect(text).toContain('140,00 zł');expect(text).toContain('45,00 zł');
  expect(text).not.toMatch(/USD|CNY/);expect(text).toContain('55–70 dni');
  const radios=node.querySelectorAll<HTMLInputElement>('input[type=radio]');expect(radios.length).toBe(2);
  await act(async()=>radios[0].click());
  const button=[...node.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent==='Zatwierdź wysyłkę')!;
  await act(async()=>{button.click();await new Promise(r=>setTimeout(r,0));});
  const request=fetch.mock.calls.find(([url])=>String(url).endsWith('/supplier/shipping'))!;
  expect(JSON.parse(String(request[1]?.body))).toEqual({service:'free'});
 }finally{await act(async()=>root.unmount());node.remove();vi.restoreAllMocks();}
});
it('odzyskuje zapisane oferty bez nowego agenta i zachowuje widok poprzedniego dostawcy',async()=>{
 const node=document.createElement('div');document.body.append(node);const root=createRoot(node);
 let reviewed=false;
 const result=()=>({summary:'Wynik',selected_product:null,suppliers:reviewed?[{url:'https://aliexpress.com/item/2.html',product_id:'2',same_use_case:true,price:22.50,currency:'USD',source_evidence:{variant:{offerSalePrice:22.50,currency:'USD'},shipping_options:[{freightAmount:50.00,freightCurrency:'USD',estimatedDeliveryTime:'8-12day'}]}}]:[],proposals:reviewed?[{url:'https://aliexpress.com/item/2.html',product_id:'2',sku_id:'22',kind:'replacement',title:'Tańsza poduszka',variant:'A / 40X10CM',price_pln:90.00,total_pln:290.00,delivery:{cost_pln:200.00,cost:50.00,currency:'USD',time:'8-12day'},delivery_options:[{service:'STANDARD',cost_pln:12.00,time:'9-16day',total_pln:102.00,fastest:false},{service:'PREMIUM',cost_pln:200.00,time:'8-12day',total_pln:290.00,fastest:true}]}]:[]});
 const fetch=vi.spyOn(globalThis,'fetch').mockImplementation(async(input,init)=>{
  const url=String(input);
  if(url.endsWith('/revalidate')){reviewed=true;return Response.json({status:'partial',product_ready:false});}
  if(url.endsWith('/supplier/view'))return Response.json({product:{ready:true,product_id:'1',sku_id:'11',url:'https://aliexpress.com/item/1.html',costs_pln:{product:17300,shipping:400,total:17700}}});
  if(url.includes('/sessions/'))return Response.json({session:{id:'s1',stage:'supplier',status:'partial',result:result()},calls:[],assets:[]});
  return Response.json({product:{id:'p1',name:'Poduszka'},stages:[{key:'supplier',session_id:'s1',status:'partial',result:result()}],sessions:[],assets:[]});
 });
 try{
  await act(async()=>{root.render(<ProductWorkspace id="p1" initialTab="supplier" onBack={()=>{}}/>);await new Promise(r=>setTimeout(r,0));});
  expect(node.textContent).toContain('Dotychczasowa oferta');expect(node.textContent!.replace(/\s/g,' ')).toContain('177,00 zł');
  const b=[...node.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent==='Pokaż zapisane oferty')!;
  await act(async()=>{b.click();await new Promise(r=>setTimeout(r,0));});
  expect(node.textContent).toContain('Tańsza poduszka');expect(node.textContent).toContain('A / 40X10CM');expect(node.textContent!.replace(/\s/g,' ')).toContain('102,00 zł');
  expect(node.textContent!.replace(/\s/g,' ')).toContain('9-16 dni');expect(node.textContent!.replace(/\s/g,' ')).toContain('290,00 zł');expect(node.textContent).not.toContain('Wybrana oferta');
  const writes=fetch.mock.calls.filter(([,init])=>init?.method==='POST');
  expect(writes).toHaveLength(1);expect(String(writes[0][0])).toBe('/api/sessions/s1/revalidate');expect(JSON.parse(String(writes[0][1]?.body))).toEqual({review_only:true});
 }finally{await act(async()=>root.unmount());node.remove();vi.restoreAllMocks();}
});
it('gotowy wybór, którego lista sprawdzonych ofert nie przyjmuje (dostawa agenta w CNY przy cenie w USD), jest pokazany zamiast „Nie wybrano oferty”',async()=>{
 // AI zapisało w suppliers dostawę tylko w CNY, a serwer ma gotowy SKU z kosztem w złotych.
 const node=document.createElement('div');document.body.append(node);const root=createRoot(node);
 const product={ready:true,url:'https://www.aliexpress.com/item/1005090000000005.html',product_id:'1005090000000005',sku_id:'12000100000000013',details:{title:'Lampka sowa z latarnią'},
  variant:{label:'White with lantern',stock:4},reputation:{tier:'weak',orders:87,rating:4.6,reviews:12,store:{storeName:'Example Lighting Store'}},
  costs_pln:{currency:'PLN',product:3187,shipping:371,total:3558,effective_date:'2026-11-09',rates:{PLN:1,USD:3.92}}};
 const result={selected_product:product,recommended_supplier_url:product.url,suppliers:[{name:'Example Lighting Store',url:product.url,exact_match:true,same_use_case:true,sku_id:product.sku_id,
  source_evidence:{variant:{offerSalePrice:7.86,currency:'USD'},shipping_options:[{serviceName:'CAINIAO_STANDARD',freightAmount:19.47,freightCurrency:'CNY',estimatedDeliveryTime:'9-15day'}]}}]};
 vi.spyOn(globalThis,'fetch').mockImplementation(async(input)=>{
  const url=String(input);
  if(url.endsWith('/supplier/view'))return Response.json({product});
  if(url.includes('/sessions/'))return Response.json({session:{id:'s1',stage:'supplier',status:'completed',result},calls:[],assets:[]});
  if(url.endsWith('/colors'))return Response.json({variants:[],chosen:[],colors:[],source:'suggested'});
  return Response.json({product:{id:'p1',name:'Lampka'},stages:[{key:'supplier',session_id:'s1',status:'completed',result}],sessions:[],assets:[]});
 });
 try{
  await act(async()=>{root.render(<ProductWorkspace id="p1" initialTab="supplier" onBack={()=>{}}/>);await new Promise(r=>setTimeout(r,0));});
  const text=node.textContent!.replace(/\s/g,' ');
  expect(text).not.toContain('Nie wybrano oferty');expect(text).toContain('Lampka sowa z latarnią');
  expect(text).toContain('35,58 zł');expect(text).toContain('White with lantern');expect(text).toContain('Example Lighting Store');
 }finally{await act(async()=>root.unmount());node.remove();vi.restoreAllMocks();}
});
