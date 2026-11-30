import {describe,expect,it} from 'vitest';
import {compareTranslation,htmlSentences,translationRule,canTranslateStore} from './store-translation';
import {STORE_TRANSLATION_BUILD_INSTRUCTION,STORE_TRANSLATION_REVIEW_INSTRUCTION} from './store-translation-instructions';
import {STORE_SALE_REVIEW_INSTRUCTION,SALE_REVIEW_PURCHASE,SALE_REVIEW_LAUNCH,SALE_REVIEW_OUTRO} from './store-sale-instructions';
import {localizeStoreInstruction} from './store-market';
import {snapshotMarket} from '../shared/markets';

// Wersja językowa sklepu: sprawdzenia serwera porównujące paczkę z zaakceptowanym źródłem i kontrakty agentów.
const H='a'.repeat(64);
const html=(lang:string,body:string)=>Buffer.from(`<!doctype html><html lang="${lang}"><head><title>Pompix</title><style>.x{}</style></head><body>${body}<script>const t='Ten skrypt nie jest tekstem dla klienta strony';</script></body></html>`);
const source=new Map<string,Buffer>([
 ['index.html',html('pl','<h1>Pompka Pompix</h1><p>Napompujesz oponę roweru w kilka minut bez stacji.</p><p>Wyświetlacz pokazuje ciśnienie i sam zatrzymuje pompowanie.</p><p>Akumulator wystarcza na kilka pełnych pompowań samochodu.</p><p>Sprzedawca: Kołomir sp. z o.o., ul. Prosta 1, 00-850 Warszawa.</p>')],
 ['img/hero.jpg',Buffer.from([1,2,3])],['img/banner.png',Buffer.from([4,5,6])],['fonts/inter.woff2',Buffer.from([7])],
]);
const report=(extra:any={})=>({path:'translation-report.json',bytes:Buffer.from(JSON.stringify({source_build_id:'s',source_hash:H,target_locale:'de-DE',changed_files:['index.html'],css_changes:[],replaced_media:[],kept_untranslated:[],...extra}))});
const merchant={name:'Kołomir sp. z o.o.',address:'ul. Prosta 1, 00-850 Warszawa',court:'Sąd Rejonowy dla m.st. Warszawy'};
const german=html('de','<h1>Pompka Pompix</h1><p>Du pumpst den Fahrradreifen in wenigen Minuten ohne Tankstelle auf.</p><p>Das Display zeigt den Druck und stoppt das Pumpen automatisch.</p><p>Der Akku reicht für mehrere volle Autofüllungen hintereinander.</p><p>Sprzedawca: Kołomir sp. z o.o., ul. Prosta 1, 00-850 Warszawa.</p>');
const same=(path:string)=>({path,bytes:source.get(path)!});

describe('wersja językowa sklepu — sprawdzenia serwera',()=>{
 it('zdania z tekstu strony bez skryptów i stylów, od sześciu słów',()=>{
  const s=htmlSentences(source.get('index.html')!.toString());
  expect([...s]).toContain('Napompujesz oponę roweru w kilka minut bez stacji.');
  expect([...s].some(x=>x.includes('skrypt'))).toBe(false);expect(s.has('Pompka Pompix')).toBe(false);
 });
 it('przyjmuje pełne tłumaczenie z tymi samymi multimediami; dane sprzedawcy nie są resztką języka',()=>{
  const r=compareTranslation(source,[{path:'index.html',bytes:german},same('img/hero.jpg'),same('img/banner.png'),same('fonts/inter.woff2'),report()],{sourceHash:H,sameLanguage:false,merchant});
  expect(r.problems).toEqual([]);expect(r.summary).toMatchObject({report:true,media_changes:[],identical_count:0});
 });
 it('odsyła do poprawki zdania bez tłumaczenia, niezgłoszoną zmianę multimediów i brak raportu',()=>{
  const r=compareTranslation(source,[{path:'index.html',bytes:source.get('index.html')!},{path:'img/hero.jpg',bytes:Buffer.from([9])},same('img/banner.png')],{sourceHash:H,sameLanguage:false,merchant});
  expect(r.problems.join('\n')).toMatch(/Brak poprawnego translation-report.json/);
  expect(r.problems.join('\n')).toContain('fonts/inter.woff2 (removed), img/hero.jpg (changed)');
  expect(r.problems.join('\n')).toMatch(/Zdania pozostawione w języku źródła \(3\)/);
  expect(r.summary.identical_sentences.map((x:any)=>x.text)).not.toContain(expect.stringContaining('KLASA'));
 });
 it('zgłoszona wymiana obrazu z napisem przechodzi; raport innej wersji źródła nie',()=>{
  const files=[{path:'index.html',bytes:german},same('img/hero.jpg'),{path:'img/banner-de.png',bytes:Buffer.from([8])},same('fonts/inter.woff2')];
  expect(compareTranslation(source,[...files,report({replaced_media:[{path:'img/banner.png',replacement:'img/banner-de.png',reason:'napis na banerze'}]})],{sourceHash:H,sameLanguage:false,merchant}).problems).toEqual([]);
  expect(compareTranslation(source,[...files,report({source_hash:'b'.repeat(64),replaced_media:[{path:'img/banner.png',replacement:'img/banner-de.png'}]})],{sourceHash:H,sameLanguage:false,merchant}).problems.join()).toMatch(/innej wersji źródła/);
 });
 it('ten sam język (de-DE → de-AT) nie liczy identycznych zdań',()=>{
  expect(compareTranslation(source,[...[...source.keys()].map(same),report()],{sourceHash:H,sameLanguage:true,merchant}).problems).toEqual([]);
 });
 it('źródłem jest wyłącznie gotowy sklep do sprzedaży bez trwającej poprawki',()=>{
  const ok={build_mode:'full',sale_stage:'sale',status:'ready',candidate_hash:H,edit_mode:null};
  expect(canTranslateStore(ok)).toBe(true);expect(canTranslateStore({...ok,status:'awaiting_publish'})).toBe(true);
  for(const bad of [{status:'building'},{sale_stage:'setup'},{build_mode:'visual_preview'},{edit_mode:'sale'},{candidate_hash:null}])expect(canTranslateStore({...ok,...bad})).toBe(false);
 });
});

describe('wersja językowa sklepu — kontrakty agentów',()=>{
 it('kreator tłumaczy gotową paczkę zamiast budować z szablonu i zachowuje kontrakt sprzedaży',()=>{
  for(const s of ['WERSJI JĘZYKOWEJ','source_bundle_url','translation-report.json','replaced_media','Higgsfield','regulamin.html','./checkout','./offer','store-bundle.json'])expect(STORE_TRANSLATION_BUILD_INSTRUCTION).toContain(s);
  expect(STORE_TRANSLATION_BUILD_INSTRUCTION).not.toContain('ZADANIE W JEDNYM ZDANIU: odtwórz stronę z nagrania');
 });
 it('odbiór porównuje ze źródłem, a sprzedaż i czternaście sprawdzeń są wspólne z pełnym sklepem',()=>{
  expect(STORE_TRANSLATION_REVIEW_INSTRUCTION).toContain('context.translation.source_url');
  for(const part of [SALE_REVIEW_PURCHASE,SALE_REVIEW_LAUNCH,SALE_REVIEW_OUTRO]){expect(STORE_TRANSLATION_REVIEW_INSTRUCTION).toContain(part);expect(STORE_SALE_REVIEW_INSTRUCTION).toContain(part);}
  expect(SALE_REVIEW_OUTRO).toContain('dokładnie czternaście checks');
  // Zakup nie może stanąć na pustym adresie, a starsze maile testowe nie mogą oblać nowej zasady dostawy.
  expect(SALE_REVIEW_PURCHASE).toContain('„Odbiór Testowy”');expect(SALE_REVIEW_PURCHASE).toContain('nigdy w ramce');expect(SALE_REVIEW_PURCHASE).toContain('nigdy w starszych');
  expect(SALE_REVIEW_LAUNCH).toContain('starsze maile tej budowy to historia');
  expect(STORE_SALE_REVIEW_INSTRUCTION).toContain('nie po nazwie kroju');
 });
 it('zasada języka źródła i celu jest doklejana po lokalizacji polecenia, także dla celu PL',()=>{
  const de=snapshotMarket('de-DE','global-default'),pl=snapshotMarket('pl-PL','global-default');
  expect(translationRule({source_market:pl,target_market:de,source_hash:H})).toContain('pl-PL (język polski) → ta budowa de-DE (język niemiecki');
  expect(translationRule({source_market:de,target_market:pl,source_hash:H})).toContain('→ ta budowa pl-PL (język polski, klienci w Polsce, waluta PLN)');
  expect(localizeStoreInstruction(STORE_TRANSLATION_BUILD_INSTRUCTION,de)).not.toMatch(/Darmowa dostawa/);
 });
});
