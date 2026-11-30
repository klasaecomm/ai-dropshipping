import {describe,expect,it} from 'vitest';
import {colorPromptLine,colorVariants,creativeSelected,fitsCreativeColor,skuProps,COLOR_POLICY,type CreativeVariant} from './product-colors';

// Typowe kształty wariantów: pod „Color” (14) sprzedawcy wpisują kolory, wzory, ilości i rozmiary.
const v=(skuId:string,skuAttr:string,label:string,offerSalePrice:number,extra:Record<string,unknown>={})=>({skuId,skuAttr,label,offerSalePrice,currency:'PLN',stock:50,saleable:true,imageUrl:`https://ae.example/${skuId}.jpg`,...extra});
const offer=(sku:string,variants:any[])=>({ready:true,product_id:'1005',sku_id:sku,selected_image_asset_id:'main-photo',variant:variants.find(x=>x.skuId===sku),details:{title:'T',variants},assets:[]});
const suggested=(selected:any)=>colorVariants(selected).filter(x=>x.suggested).map(x=>x.label);

describe('kolory produktu z wariantów AliExpress',()=>{
 it('fajka: kolory tej samej wysyłki i ceny są propozycją, główny SKU pierwszy',()=>{
  const fajka=[v('1','14:10;200007763:201336100','Red / China Mainland',8.40),v('2','14:350853;200007763:201336100','Silver / China Mainland',8.40),
   v('3','14:193;200007763:201336100','black / China Mainland',8.40),v('4','14:496;200007763:201336104','PURPLE / spain',8.40),v('5','14:175;200007763:201336100','green / China Mainland',8.40,{stock:0})];
  const rows=colorVariants(offer('3',fajka));
  expect(rows[0]).toMatchObject({sku_id:'3',main:true,suggested:true});
  expect(rows.filter(r=>r.suggested).map(r=>r.label)).toEqual(['black / China Mainland','Red / China Mainland','Silver / China Mainland']);
  expect(rows.find(r=>r.sku_id==='4')).toMatchObject({suggested:false,selectable:true,reason:'Inna wysyłka, rozmiar albo zestaw'});
  expect(rows.find(r=>r.sku_id==='5')).toMatchObject({suggested:false,selectable:false,reason:'Niedostępny na AliExpress'});
 });
 it('mata: inny rozmiar w nazwie to nie kolor; płatki: inna ilość i cena to nie kolor',()=>{
  const mata=[v('1','14:10','light gray 30x10cm',5.48),v('2','14:29','black 30x10cm',5.33),v('3','14:1063','green 30x10cm',5.68),v('4','14:366','black 40x10cm',6.07)];
  expect(suggested(offer('1',mata))).toEqual(['light gray 30x10cm','black 30x10cm','green 30x10cm']);
  expect(colorVariants(offer('1',mata)).find(r=>r.sku_id==='4')?.reason).toBe('Inny rozmiar albo ilość');
  const platki=[v('1','14:200004890','Pack of 4',1.95),v('2','14:200004889','Pack of 2',1.39),v('3','14:200004891','2pcs',1.76)];
  expect(suggested(offer('2',platki))).toEqual(['Pack of 2']);
 });
 it('szlafrok: wersja bez grzania (inna cena) odpada, kolory wersji z grzaniem zostają; pojedynczy wariant nie ma listy',()=>{
  const szlafrok=[v('1','5:200003528;14:173','type a / One Size',26.80),v('2','5:200003528;14:29','type a / One Size',26.80),v('3','5:200003528;14:496','no type / One Size',23.10)];
  expect(colorVariants(offer('1',szlafrok)).map(r=>[r.sku_id,r.suggested])).toEqual([['1',true],['2',true],['3',false]]);
  expect(colorVariants(offer('1',szlafrok)).find(r=>r.sku_id==='3')?.reason).toBe('Inna cena — zwykle inny model albo zestaw');
  const pompka=[v('1','200000182:193;200007763:201336104','Battery Powered / spain',28.40)];
  expect(colorVariants(offer('1',pompka)).map(r=>r.sku_id)).toEqual(['1']);
  expect(skuProps('14:175#Pink;5:100')).toEqual({14:'175',5:'100'});
 });
 it('kreacja w innym kolorze widzi ten kolor, a research liczy się dalej z głównego SKU',()=>{
  const selected=offer('1',[v('1','14:10','Red',9),v('2','14:29','Blue',9)]);
  const single:CreativeVariant={policy:COLOR_POLICY,mode:'single',offer_product_id:'1005',main_sku_id:'1',sku_ids:['2'],labels:['Blue'],image_asset_ids:['blue-photo'],image_asset_id:'blue-photo'};
  const s={input:{previous:{supplier:{selected_product:selected}},options:{creative_variant:single}}};
  expect(creativeSelected(s)).toMatchObject({sku_id:'2',variant:{label:'Blue'},selected_image_asset_id:'blue-photo',creative_variant:{mode:'single',colour:'Blue'}});
  expect(s.input.previous.supplier.selected_product.sku_id).toBe('1');
  expect(fitsCreativeColor(single,{depicted_sku_ids:['1']})).toBe(false);expect(fitsCreativeColor(single,{depicted_sku_ids:[]})).toBe(true);expect(fitsCreativeColor(single,{depicted_sku_ids:['2']})).toBe(true);
  const mix:CreativeVariant={...single,mode:'mix',sku_ids:['1','2'],labels:['Red','Blue'],image_asset_ids:['main-photo','blue-photo'],image_asset_id:'board'};
  const m={input:{previous:{supplier:{selected_product:selected}},options:{creative_variant:mix}}};
  expect(creativeSelected(m)).toMatchObject({sku_id:'1',selected_image_asset_id:'board',variant:{label:'Red + Blue'},creative_variant:{mode:'mix',colours:['Red','Blue']}});
  // Film i kopia wideo przyjmują jedno zdjęcie: mix daje w nich pierwszy kolor.
  expect(creativeSelected(m,{video:true})).toMatchObject({sku_id:'1',selected_image_asset_id:'main-photo',creative_variant:{mode:'single',colour:'Red'}});
  expect(colorPromptLine(m)).toContain('left to right: Red, Blue');expect(colorPromptLine(s)).toContain('(Blue)');
  expect(colorPromptLine({input:{options:{}}})).toBe('');expect(creativeSelected({input:{previous:{supplier:{selected_product:selected}},options:{}}})).toBe(selected);
 });
});
