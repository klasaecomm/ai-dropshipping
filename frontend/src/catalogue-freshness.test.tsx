// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {it,expect,vi} from 'vitest';
import {ProductCatalogue} from './App';
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
// Odczyty listy się nie nakładają (lib/poll.ts), ale akcja w wierszu odświeża listę od razu — spóźniony odczyt z tła
// nie może nadpisać nowszego stanu ani zmienić odmontowanej listy.
it('a delayed catalogue poll cannot overwrite newer product status or update an unmounted catalogue',async()=>{
 vi.useFakeTimers();const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 let release:(response:Response)=>void;let reads=0;
 const product=(name:string)=>({id:'p1',name,family:'Produkt',brand_name:'Marka',stages:[],assets:[],created_at:'2026-10-06T20:00:00Z'});
 vi.stubGlobal('fetch',vi.fn(async(_url:string,init?:RequestInit)=>{
  if(init?.method==='POST')return Response.json({pinned_at:'2026-10-06T21:00:00Z'});
  reads++;
  if(reads===1)return Response.json({products:[product('Pierwsza wersja')]});
  if(reads===2)return new Promise<Response>(resolve=>{release=resolve;});
  return Response.json({products:[product('Aktualna wersja')]});
 }));
 try{
  await act(async()=>{root.render(<ProductCatalogue onOpen={()=>{}} onSearch={()=>{}}/>);});
  await act(async()=>{await vi.advanceTimersByTimeAsync(0);});
  expect(host.textContent).toContain('Pierwsza wersja');
  // Odczyt w tle (po 10 s) wisi; w tym czasie przypięcie produktu odświeża listę.
  await act(async()=>{await vi.advanceTimersByTimeAsync(10000);});
  expect(reads).toBe(2);
  await act(async()=>{(host.querySelector('button[aria-label^="Przypnij"]') as HTMLButtonElement).click();await vi.advanceTimersByTimeAsync(0);});
  expect(host.textContent).toContain('Aktualna wersja');
  await act(async()=>{release!(Response.json({products:[product('Nieaktualna wersja')]}));await vi.advanceTimersByTimeAsync(0);});
  expect(host.textContent).toContain('Aktualna wersja');expect(host.textContent).not.toContain('Nieaktualna wersja');
 }finally{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();vi.useRealTimers();}
});
