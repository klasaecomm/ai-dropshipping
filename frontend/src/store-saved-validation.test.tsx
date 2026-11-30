// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import {ProductWorkspace} from './components/product-workspace';
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;

it('checks saved competitor materials from the stage menu without starting or resuming a download',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 let checked=false;
 const result={source_mode:'download_v1',summary:'Pobrano stronę',assets:[],render_error:'Strona nie udostępniła widocznego produktu i załadowanych zdjęć.',missing_requirements:['stary piksel']};
 const session=()=>({id:'saved-store',stage:'store',status:checked?'completed':'partial',can_resume:true,result:checked?{...result,missing_requirements:[]}:result,input:{options:{}}});
 const transport=vi.spyOn(globalThis,'fetch').mockImplementation(async(input,init)=>{
  const url=String(input);
  if(url.endsWith('/revalidate')){checked=true;return Response.json({status:'completed'});}
  if(url.includes('/api/sessions/'))return Response.json({session:session(),calls:[],assets:[]});
  return Response.json({product:{id:'p-store',name:'Budzik',brand_name:'Ptaszyna',landing_page:'https://shop.example/products/budzik'},stages:[{key:'store',session_id:'saved-store',status:session().status,result:session().result}],sessions:[session()],assets:[]});
 });
 const flush=async()=>{await act(async()=>{for(let i=0;i<10;i++)await new Promise(r=>setTimeout(r,0));});};
 try{
  await act(async()=>root.render(<ProductWorkspace id="p-store" initialTab="store" onBack={()=>{}}/>));await flush();
  expect(host.querySelector('[aria-label="Powód braku podglądu"]')?.textContent).toContain(result.render_error);
  const menu=host.querySelector('[aria-label="Więcej akcji etapu"]')!.closest('details')!;
  expect(menu).not.toBeNull();menu.open=true;
  const button=[...menu.querySelectorAll('button')].find(b=>b.textContent==='Sprawdź zapisane materiały')!;
  expect(button).toBeTruthy();await act(async()=>button.click());await flush();
  const posts=transport.mock.calls.filter(([,init])=>init?.method==='POST');
  expect(posts.map(([url])=>String(url))).toEqual(['/api/sessions/saved-store/revalidate']);
  expect(checked).toBe(true);
 }finally{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();}
});
