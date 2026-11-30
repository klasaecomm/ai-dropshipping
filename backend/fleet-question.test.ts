import {expect,it} from 'vitest';
import {poPrzeciazeniu} from './flota-blad';

it('poPrzeciazeniu (ocena obrazów z własnym fetch): ponawia odmowę 503 lub przeciążenie, najwyżej 5 minut',async()=>{
 const sleeps:number[]=[];const sleep=async(ms:number)=>{sleeps.push(ms);};
 let n=0;const busy={ok:false,status:502,blad:'Our servers are currently overloaded. Please try again later.'};
 expect(await poPrzeciazeniu(async()=>++n<3?busy:{ok:true,status:200,blad:''},{sleep})).toMatchObject({ok:true});expect(n).toBe(3);
 n=0;expect(await poPrzeciazeniu(async()=>{n++;return {ok:false,status:500,blad:'Wewnętrzny błąd'};},{sleep})).toMatchObject({status:500});expect(n).toBe(1);
 n=0;sleeps.length=0;expect(await poPrzeciazeniu(async()=>{n++;return busy;},{sleep})).toBe(busy);expect(n).toBe(21);expect(sleeps.reduce((a,b)=>a+b,0)).toBe(300_000);
 n=0;sleeps.length=0;const slots={ok:false,status:503,blad:'All client slots are occupied; try again later'};
 expect(await poPrzeciazeniu(async()=>++n<3?slots:{ok:true,status:200,blad:''},{sleep})).toMatchObject({ok:true});expect(n).toBe(3);
 n=0;sleeps.length=0;expect(await poPrzeciazeniu(async()=>{n++;return slots;},{sleep})).toBe(slots);expect(n).toBe(21);expect(sleeps.reduce((a,b)=>a+b,0)).toBe(300_000);
 n=0;expect(await poPrzeciazeniu(async()=>{n++;return {ok:false,status:504,blad:'All client slots are occupied; try again later'};},{sleep})).toMatchObject({status:504});expect(n).toBe(1);
});
