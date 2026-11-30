import {expect,it,vi} from 'vitest';
vi.mock('./db',()=>({baza:()=>({query:vi.fn()})}));
vi.mock('./store-runtime',()=>({commerce:vi.fn()}));
vi.mock('./store-launch',()=>({launchState:vi.fn()}));
import {currentProposal} from './store-sale';
it('propozycja według aktualnego przelicznika z zapisanego kosztu: 25,00 USD × 3 + 130,00 CNY',()=>{
 const p={unit_amount:76599,source:{product_id:'1',sku_id:'2',price:25.00,currency:'USD',shipping:130.00,shipping_currency:'CNY'},fx:{effective_date:'2026-10-27',rates:{USD:3.66,CNY:0.513}}};
 // 25,00 × 3,66 = 91,50 zł × 3 = 274,50 + 130,00 × 0,513 = 66,69 + cło i opłaty UE paczki z Chin (6,15 € × 4,3627 = 26,84 zł)
 // → 368,03 → 368,99 zł; magazyn w UE — bez cła: 341,19 → 341,99 zł.
 expect(currentProposal(p,null,{ship_from:'CN',eur:4.3627})).toBe(36899);
 expect(currentProposal(p,null,{ship_from:'ES',eur:4.3627})).toBe(34199);
 // Bez kursu EUR (NBP niedostępny) — zapisana propozycja, nie cena bez cła.
 expect(currentProposal(p,null)).toBe(76599);
 expect(currentProposal(p,{id:'de-DE'})).toBe(76599);
});
