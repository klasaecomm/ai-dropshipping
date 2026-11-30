import {describe,expect,it} from 'vitest';
import {snapshotMarket} from '../shared/markets';
import {chooseProductName,offerLineName,offerProductName,pageProductName,polishLetters,productNameProblem,withoutBrand} from './store-product-name';

// Nazwa produktu dla kasy i maili ze sklepu rynku: przykładowe tytuły stron.
const PL=snapshotMarket('pl-PL','legacy'),CZ=snapshotMarket('cs-CZ','explicit'),DE=snapshotMarket('de-DE','explicit'),HU=snapshotMarket('hu-HU','explicit'),LT=snapshotMarket('lt-LT','explicit'),GB=snapshotMarket('en-GB','explicit');
const page=(title:string,og?:string)=>`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${og?`<meta property="og:title" content="${og}">`:''}</head><body></body></html>`;
const WORKING='koc z rękawem i podgrzewaniem dla dużych';

describe('nazwa produktu ze strony',()=>{
 it('og:title, potem <title>, bez marki i dopisków, wielką literą',()=>{
  expect(pageProductName(page('softwren – przytulny podgrzewany koc z rękawami','softwren – przytulny podgrzewany koc z rękawami'),'softwren')).toBe('Przytulny podgrzewany koc z rękawami');
  expect(pageProductName(page('softwren – útulná vyhřívaná deka s rukávy','softwren – útulná vyhřívaná deka s rukávy'),'softwren','cs')).toBe('Útulná vyhřívaná deka s rukávy');
  expect(pageProductName(page('softwren – kuschelige beheizbare Decke mit Ärmeln'),'softwren','de')).toBe('Kuschelige beheizbare Decke mit Ärmeln');
  // og:title krótszy niż <title> z wyliczeniem albo hasłem — bierzemy og:title.
  expect(pageProductName(page('Nightova — zestaw podróżny do snu: opaska na oczy, poduszka pod szyję i koc','Nightova — zestaw podróżny do snu'),'Nightova')).toBe('Zestaw podróżny do snu');
  expect(pageProductName(page('Lirana — szpatułka z giętką końcówką. Cały krem do dna.'),'Lirana')).toBe('Szpatułka z giętką końcówką');
  expect(pageProductName(page('Merila | Rękawice do sierści – bez rolek, bez taśmy'),'Merila')).toBe('Rękawice do sierści');
  // Marka na końcu, atrybuty w innej kolejności, encje HTML.
  expect(pageProductName('<meta content="Lampka do ziół z wyłącznikiem &#8211; Jaśniak" property="og:title"><title>x</title>','Jaśniak')).toBe('Lampka do ziół z wyłącznikiem');
  expect(pageProductName(page('Wavio &mdash; deszczownica z wkładem zmiękczającym'),'Wavio')).toBe('Deszczownica z wkładem zmiękczającym');
  // Sama marka albo brak tytułu — strona nie daje nazwy.
  expect(pageProductName(page('softwren'),'softwren')).toBeNull();
  expect(pageProductName('<html><body>bez tytułu</body></html>','softwren')).toBeNull();
  expect(withoutBrand('softwren: Útulná deka','softwren')).toBe('Útulná deka');
 });
 it('polskie litery spoza alfabetu rynku; czeskie i węgierskie ó oraz litewskie ą/ę zostają',()=>{
  expect(polishLetters(WORKING,CZ)).toEqual(['ę','ż']);
  expect(polishLetters('Útulná vyhřívaná deka s rukávy',CZ)).toEqual([]);
  expect(polishLetters('Puha fűthető takaró, jó meleg',HU)).toEqual([]);
  expect(polishLetters('Šildoma antklodė su rankovėmis ąę',LT)).toEqual([]);
  expect(polishLetters('Heated dressing gown żółty',GB)).toEqual(['ż','ó','ł']);
 });
 it('zasady nazwy: długość, znaczniki i adresy, polskie litery i robocza nazwa w sklepie innego rynku',()=>{
  expect(productNameProblem('Útulná vyhřívaná deka s rukávy',CZ,WORKING)).toBeNull();
  expect(productNameProblem(WORKING,PL,WORKING)).toBeNull();
  expect(productNameProblem(WORKING,CZ,WORKING)).toMatch(/polskie litery \(ę, ż\).*Czechy/);
  expect(productNameProblem('Lampka do czytania',DE,'Lampka do czytania')).toMatch(/roboczą nazwą produktu z panelu/);
  expect(productNameProblem('ab',DE)).toMatch(/ma 2 znaków/);
  expect(productNameProblem('x'.repeat(121),DE)).toMatch(/ma 121 znaków/);
  expect(productNameProblem('Župan <b>nový</b>',CZ)).toMatch(/znaczniki/);
  expect(productNameProblem('Župan https://softwren.example',CZ)).toMatch(/adres/);
 });
});

describe('wybór nazwy dla kasy i maili',()=>{
 const cz=page('softwren – útulná vyhřívaná deka s rukávy','softwren – útulná vyhřívaná deka s rukávy');
 it('commerce.product_name z paczki ma pierwszeństwo; marka na początku odpada, myślnik w nazwie zostaje',()=>{
  expect(chooseProductName({given:'Útulná vyhřívaná deka s rukávy',html:cz,brand:'softwren',market:CZ,working:WORKING})).toEqual({name:'Útulná vyhřívaná deka s rukávy',source:'bundle'});
  expect(chooseProductName({given:'softwren — Útulná deka',html:null,brand:'softwren',market:CZ,working:WORKING})).toEqual({name:'Útulná deka',source:'bundle'});
  expect(chooseProductName({given:'Župan 2-v-1 - s kapucí',html:null,brand:'softwren',market:CZ,working:WORKING})).toEqual({name:'Župan 2-v-1 - s kapucí',source:'bundle'});
 });
 it('bez nazwy w paczce albo z błędną — tytuł strony; w sklepie PL na końcu robocza z panelu',()=>{
  expect(chooseProductName({given:undefined,html:cz,brand:'softwren',market:CZ,working:WORKING})).toEqual({name:'Útulná vyhřívaná deka s rukávy',source:'page'});
  expect(chooseProductName({given:WORKING,html:cz,brand:'softwren',market:CZ,working:WORKING})).toEqual({name:'Útulná vyhřívaná deka s rukávy',source:'page'});
  expect(chooseProductName({given:undefined,html:'<html></html>',brand:'softwren',market:PL,working:WORKING})).toEqual({name:WORKING,source:'panel'});
 });
 it('sklep innego rynku bez nazwy w swoim języku: uwaga dla budującego z commerce.product_name, nigdy polska robocza nazwa',()=>{
  const r=chooseProductName({given:undefined,html:page('softwren – koc z rękawem i podgrzewaniem dla dużych'),brand:'softwren',market:CZ,working:WORKING});
  expect(r).toEqual({problem:expect.stringContaining('commerce.product_name')});
  expect((r as {problem:string}).problem).toMatch(/Koc z rękawem i podgrzewaniem dla dużych.*polskie litery.*cs-CZ/);
  expect(chooseProductName({given:'',html:null,brand:'softwren',market:DE,working:'Lampka do czytania'})).toHaveProperty('problem');
 });
 it('linia kasy „marka - nazwa” i nazwa do maili z oferty (także sprzed product_name)',()=>{
  expect(offerLineName('softwren','Útulná vyhřívaná deka s rukávy')).toBe('softwren - Útulná vyhřívaná deka s rukávy');
  expect(offerLineName(null,'Župan')).toBe('Župan');
  expect(offerProductName({name:'softwren — Útulná deka',product_name:'Útulná deka'},'softwren')).toBe('Útulná deka');
  expect(offerProductName({name:'softwren - Útulná deka'},'softwren')).toBe('Útulná deka');
  expect(offerProductName({name:'softwren — koc z rękawem i podgrzewaniem dla dużych'},'softwren')).toBe('koc z rękawem i podgrzewaniem dla dużych');
  expect(offerProductName({name:'Inna marka — Szlafrok'},'softwren')).toBe('Inna marka — Szlafrok');
  expect(offerProductName(null,'softwren')).toBeNull();
 });
});
