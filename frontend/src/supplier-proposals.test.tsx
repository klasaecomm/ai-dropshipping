// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {it,expect,vi} from 'vitest';
import {SupplierProposals} from './components/visual-product-workspace';
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
// Oferty odsiane przez agenta idą do niej — „Biorę tę ofertę” albo „Odrzuć”; 0 opinii to „brak opinii”.
it('pokazuje oferty do decyzji w złotych, „brak opinii” zamiast oceny 0 i chowa odrzucone',async()=>{
 const node=document.createElement('div');document.body.append(node);const root=createRoot(node);
 const take=vi.fn(),reject=vi.fn();
 const proposals=[
  {url:'https://www.aliexpress.com/item/1.html',product_id:'1',sku_id:'11',title:'Szlafrok Stone',kind:'replacement',price:20,currency:'USD',price_pln:80,delivery:{cost:0.99,currency:'USD',cost_pln:3.96,time:'90'},reputation:{orders:1000,rating:4.9,reviews:564,tier:'target'},reasons:['Dostawa do Polski według AliExpress: brak terminu w dniach (API: „90”)']},
  {url:'https://www.aliexpress.com/item/2.html',product_id:'2',sku_id:null,title:'Szlafrok nowy',kind:'exact',price:30,currency:'USD',price_pln:120,delivery:{cost:0,currency:'USD',time:'8-13day'},reputation:{orders:19,rating:null,reviews:0,tier:'no_reviews'},reasons:[]},
  {url:'https://www.aliexpress.com/item/3.html',product_id:'3',title:'Odrzucona',kind:'exact',rejected_at:'2026-10-28T10:00:00Z',reasons:[]},
 ];
 try{
  await act(async()=>root.render(<SupplierProposals proposals={proposals} busy={false} onTake={take} onReject={reject}/>));
  const text=node.textContent!.replace(/\s/g,' ');
  expect(text).toContain('Oferty do Twojej decyzji');expect(text).toContain('Ten sam produkt');expect(text).toContain('Alternatywa do oceny');
  expect(text).toContain('produkt 80,00 zł');expect(text).toContain('dostawa 3,96 zł, 90');expect(text).toContain('dostawa darmowa, 8-13 dni');
  expect(text).toContain('19 zamówień · brak opinii');expect(text).not.toContain('Odrzucona');
  const buttons=[...node.querySelectorAll<HTMLButtonElement>('button')];
  await act(async()=>buttons.find(b=>b.textContent==='Biorę tę ofertę')!.click());
  await act(async()=>buttons.filter(b=>b.textContent==='Odrzuć')[1].click());
  expect(take).toHaveBeenCalledWith(proposals[0]);expect(reject).toHaveBeenCalledWith(proposals[1]);
 }finally{await act(async()=>root.unmount());node.remove();}
});
// Kilka najlepszych ofert także obok wybranej — wybrana bez przycisków, polecana przez agenta oznaczona.
it('obok wybranej oferty pokazuje najlepsze oferty z oznaczeniem wybranej i polecanej przez agenta',async()=>{
 const node=document.createElement('div');document.body.append(node);const root=createRoot(node);
 const take=vi.fn(),reject=vi.fn();
 const selected={url:'https://www.aliexpress.com/item/1005090000000011.html',product_id:'1005090000000011',sku_id:'12000100000000017',title:'Lampka C',kind:'exact',variant:'C',total_pln:85.00,price_pln:43.00,delivery:{cost:70.00,currency:'CNY',cost_pln:41.92,time:'13-16day'},reputation:{orders:0,rating:null,reviews:0,tier:'no_reviews'},reasons:[],selected:true,recommended:true};
 const other={url:'https://www.aliexpress.com/item/1005090000000009.html',product_id:'1005090000000009',sku_id:'12000100000000016',title:'Lampka C (Choice)',kind:'exact',variant:'C',total_pln:97.4,price_pln:93.45,delivery:{cost:0.99,currency:'USD',cost_pln:3.95,time:'11-18day'},reputation:{orders:0,rating:null,reviews:0,tier:'no_reviews'},reasons:[],selected:false,recommended:false};
 try{
  await act(async()=>root.render(<SupplierProposals proposals={[selected,other]} busy={false} onTake={take} onReject={reject}/>));
  const text=node.textContent!.replace(/\s/g,' ');
  expect(text).toContain('Najlepsze oferty');expect(text).not.toContain('Agent nie wybrał');
  expect(text).toContain('Wybrana');expect(text).toContain('Polecana przez agenta');expect(text).toContain('Razem z dostawą: 97,40 zł');
  const buttons=[...node.querySelectorAll<HTMLButtonElement>('button')];
  expect(buttons.filter(b=>b.textContent==='Biorę tę ofertę')).toHaveLength(1);
  await act(async()=>buttons.find(b=>b.textContent==='Biorę tę ofertę')!.click());
  expect(take).toHaveBeenCalledWith(other);
  // Sama wybrana, bez alternatyw: nic do pokazania.
  await act(async()=>root.render(<SupplierProposals proposals={[selected]} busy={false} onTake={take} onReject={reject}/>));
  expect(node.textContent).toBe('');
 }finally{await act(async()=>root.unmount());node.remove();}
});
