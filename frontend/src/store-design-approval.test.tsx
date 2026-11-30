// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {it,expect,vi} from 'vitest';
import {StoreSalePanel} from './components/store-launch-panel';
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
it('records only explicit approval of the visible design and waits for the existing job to stop',async()=>{
 const node=document.createElement('div');document.body.append(node);const root=createRoot(node);let pending=false;
 const call=vi.fn(async(input:any)=>{if(input.action==='approve_design')pending=true;return {sale_stage:'design',status:'blocked',design:{hash:'a'.repeat(64),ready:false,approval_pending:pending},quotes:[],merchant_missing:[]};});
 try{
  await act(async()=>{root.render(<StoreSalePanel call={call} buildId="build1" productId="product1" onPublish={async()=>false}/>);await new Promise(r=>setTimeout(r,0));});
  expect(call.mock.calls.every(([p])=>p.action==='launch_status')).toBe(true);
  const button=[...node.querySelectorAll('button')].find(b=>b.textContent==='Zatwierdź wygląd i przejdź dalej')!;
  await act(async()=>{button.click();await new Promise(r=>setTimeout(r,0));});
  expect(call).toHaveBeenCalledWith({action:'approve_design',build_id:'build1',product_id:'product1',base_hash:'a'.repeat(64)});
  expect(node.textContent).toContain('Zatwierdzono — przygotowujemy kolejny etap');
  expect(call.mock.calls.some(([p])=>['domain_approve','publish_approve','launch','edit'].includes(p.action))).toBe(false);
 }finally{await act(async()=>root.unmount());node.remove();}
});
