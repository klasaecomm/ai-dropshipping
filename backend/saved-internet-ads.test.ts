import {describe,it,expect} from 'vitest';
import {mergeSavedInternet,sameInternetSource,savedInternetLinks,savedInternetReceivable,savedInternetSession} from './saved-internet-ads';
describe('saved internet sources',()=>{
 const web={internet:{items:[{url:'https://instagram.com/reel/a'}]},ads:[{id:'internet-a',source:'internet',media_asset_ids:['film']},{id:4,source:'gethookd'}]};
 it('an empty GetHookd result preserves internet links and downloaded films, not stale GetHookd ads',()=>{
  const result=mergeSavedInternet({ads:[],missing_requirements:['No GetHookd matches']},web);
  expect(result.internet).toEqual(web.internet);expect(result.ads).toEqual([web.ads[0]]);expect(result.count).toBe(1);
 });
 it('keeps new GetHookd selections and does not duplicate internet records',()=>{
  const newer={...web.ads[0],title:'new'};
  expect(mergeSavedInternet({ads:[{id:7},newer]},web).ads).toEqual([newer,{id:7}]);
 });
 it('does not recover another competitor',()=>{
  expect(sameInternetSource({evidence:{competitor:{query:'warmhood.example'}}},{evidence:{competitor:{query:'other.example'}}})).toBe(false);
 });
 it('the same brand written differently keeps its found materials (address → name, added store)',()=>{
  const landing='https://www.aliexpress.com/item/1.html';
  const before={landing_page:landing,evidence:{manual:true,brand:{id:null,name:'https://warmhood.example',query:'https://warmhood.example'}}};
  const renamed={landing_page:landing,evidence:{manual:true,brand:{id:null,name:'Warm Hood',query:'Warm Hood'},competitor_identity:{name:'Warm Hood',store_url:'https://warmhood.example/products/robe'}}};
  expect(sameInternetSource(before,renamed)).toBe(true);
  expect(sameInternetSource(before,{landing_page:landing,evidence:{manual:true,brand:{id:null,name:'Airpuff',query:'Airpuff'}}})).toBe(false);
  // Inny produkt tej samej marki to nie te same materiały.
  expect(sameInternetSource(before,{...renamed,landing_page:'https://www.aliexpress.com/item/2.html'})).toBe(false);
 });
 it('finds the older completed search under a newer empty download, without starting work',async()=>{
  const product={brand_name:'Warmhood',landing_page:'https://warmhood.example'};
  const saved={id:'saved',input:{product},result:web,search_complete:true};
  const db={query:async()=>({rows:[{...saved,id:'other',input:{product:{brand_name:'Other'}}},saved]})};
  expect((await savedInternetSession(db,'product',product)).id).toBe('saved');
 });
 // „Domek dla lalek”: 0 plików i 5 linków pokazywało „Odbierz pobrane pliki”, choć nie było czego odebrać.
 it('odbiór tylko wyeksportowanego, jeszcze nieodebranego pliku — same linki to nie pliki',()=>{
  const saved=(items:any[],status='partial')=>({search_complete:true,status,result:{internet:{items}}});
  expect(savedInternetReceivable(saved([{url:'a',media_file:null,media_asset_ids:[]},{url:'b',media_asset_ids:[]}]))).toBe(false);
  expect(savedInternetReceivable(saved([{url:'a',media_file:'internet-media/a.mp4',media_asset_ids:[]}]))).toBe(true);
  expect(savedInternetReceivable(saved([{url:'a',media_file:'internet-media/a.mp4',media_asset_ids:[],media_exported:false}]))).toBe(false);
  expect(savedInternetReceivable(saved([{url:'a',media_file:'internet-media/a.mp4',media_asset_ids:[],media_exported:true}]))).toBe(true);
  expect(savedInternetReceivable(saved([{url:'a',media_file:'internet-media/a.mp4',media_asset_ids:['x']}]))).toBe(false);
  expect(savedInternetReceivable(saved([{url:'a',media_file:'internet-media/a.mp4',media_asset_ids:[]}],'completed'))).toBe(false);
  expect(savedInternetReceivable({...saved([{url:'a',media_file:'internet-media/a.mp4'}]),search_complete:false})).toBe(false);
 });
 it('linki bez plików ze starego szukania są punktem startu agenta konkurencji',()=>{
  expect(savedInternetLinks({internet:{items:[{url:'https://www.instagram.com/reel/A/',media_asset_ids:[]},{url:'https://www.instagram.com/reel/B/',media_asset_ids:['f']},{url:'https://www.instagram.com/reel/A/'}]}}))
   .toEqual(['https://www.instagram.com/reel/A/']);
  expect(savedInternetLinks(null)).toEqual([]);
 });
});
