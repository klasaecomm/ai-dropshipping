import {expect,it,vi} from 'vitest';
vi.mock('../db',()=>({baza:()=>({query:async()=>({rows:[]})})}));
import {ask} from './chain';

const deps=(answer:any)=>{const calls:any={discarded:[],completed:[],asked:[],previews:[]};
 const d:any={reserve:async()=>({id:'call-1',cached:false}),complete:async(_c:any,r:any)=>{calls.completed.push(r);},discard:async(ids:string[])=>{calls.discarded.push(...ids);},failCall:async()=>{},checkpoint:async()=>{},
  imagePreview:async(id:string,_p:string,side?:number)=>{calls.previews.push([id,side]);return 'data:image/jpeg;base64,AA';},fleet:{pytanie:async(t:any)=>{calls.asked.push(t);return answer;}}};
 return {d,calls};};
const s={id:'s',product_id:'p'};

it('a paid answer the author wrapped differently stays complete and is not re-bought; the error is not a transient retry',async()=>{
 const {d,calls}=deps({dane:{unexpected:true},odpowiedz:'{"unexpected":true}',przebieg:'q1'});
 const r:any=await ask(s,d,'opus-copy-v1',{prompt:'x',label:'Autor',model:'claude-opus-5-5',effort:'xhigh',keepPaid:true,images:['sku'],imageSide:1024,parse:v=>{if(!v.identity)throw new Error('brak identity');return v;}});
 expect(calls.discarded).toEqual([]);expect(calls.completed).toHaveLength(1);
 expect(calls.asked[0]).toMatchObject({model:'claude-opus-5-5',effort:'xhigh'});expect(calls.previews).toEqual([['sku',1024]]);
 expect(r.error).toContain('płatnego kroku nie ponowiono');
 // auto-recovery classifies these as transient and would buy the step again
 expect(r.error).not.toMatch(/złym kształcie|niepełnym kształcie|nie zawiera poprawnych danych|poprawnego (obiektu )?JSON|kompletnej odpowiedzi agenta|Odpowiedź ma \d+ znaków/i);
});
it('steps without keepPaid keep the earlier discard behaviour',async()=>{
 const {d,calls}=deps({dane:{unexpected:true},odpowiedz:'{}',przebieg:'q1'});
 const r:any=await ask(s,d,'session-copy-v1',{prompt:'x',label:'Autor',parse:v=>{if(!v.drafts)throw new Error('x');return v;}});
 expect(calls.discarded).toEqual(['call-1']);expect(r.error).toContain('złym kształcie');expect(calls.asked[0].model).toBeUndefined();
});
