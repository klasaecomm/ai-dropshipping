import {describe,expect,it} from 'vitest';
import {floorPrice,orderProfit,raiseToFloor,MIN_MARGIN_SHARE} from './price-floor';
// Próg zarobku na przykładowych liczbach (koszt z oferty, cło i opłaty 26,47 zł).
describe('najniższa cena z zarobkiem',()=>{
 const pl=(cogs:number,importFee=2647)=>({cogs,importFee,currency:'PLN',country:'PL'});
 it('produkt za 72,99 zł zarabiał 0,51 zł; próg daje co najmniej 25% ceny, zaokrąglony do x,99',()=>{
  expect(Math.round(orderProfit({...pl(3027),price:7299})!)).toBe(51);
  const floor=floorPrice(pl(3027))!;
  expect(floor).toBe(10599);expect(floor%100).toBe(99);
  expect(orderProfit({...pl(3027),price:floor})!).toBeGreaterThanOrEqual(MIN_MARGIN_SHARE*floor);
  expect(orderProfit({...pl(3027),price:floor-100})!).toBeLessThan(MIN_MARGIN_SHARE*(floor-100));
 });
 it('magazyn w UE bez cła daje niższy próg; inny kraj liczy swój VAT i stałą prowizję waluty',()=>{
  expect(floorPrice(pl(3027,0))!).toBeLessThan(floorPrice(pl(3027))!);
  const de=floorPrice({cogs:700,importFee:600,currency:'EUR',country:'DE'})!;
  expect(orderProfit({cogs:700,importFee:600,currency:'EUR',country:'DE',price:de})!).toBeGreaterThanOrEqual(MIN_MARGIN_SHARE*de);
 });
 it('bez kosztu, stawki VAT albo końcówek waluty nie zgaduje progu',()=>{
  expect(floorPrice(pl(0))).toBeNull();
  expect(floorPrice({cogs:1000,currency:'PLN',country:'XX'})).toBeNull();
  expect(floorPrice({cogs:1000,currency:'XYZ',country:'PL'})).toBeNull();
 });
 it('plan cen ręcznych: ceny poniżej progu idą w górę, kolejne dalej coraz niższe, bieżąca wskazuje swoją cenę',()=>{
  const plan={steps:[7999,6999,5999],step:1,start:false};
  expect(raiseToFloor(plan,7699)).toEqual({steps:[7999,7699],step:1,start:false});
  expect(raiseToFloor({steps:[7999,6999,5999],step:0},7699)).toEqual({steps:[7999,7699],step:0});
  expect(raiseToFloor({steps:[5199],step:0},6999)).toEqual({steps:[6999],step:0});
  expect(raiseToFloor({steps:[5999,4999],step:1},8999)).toEqual({steps:[8999],step:0});
  // Plan nad progiem albo bez progu — ten sam obiekt (takt nie wysyła nowej oferty).
  expect(raiseToFloor(plan,5000)).toBe(plan);expect(raiseToFloor(plan,null)).toBe(plan);
 });
});
