import {describe,it,expect,vi,beforeEach} from 'vitest';
vi.mock('./fleet-chain',async()=>{const actual=await vi.importActual<any>('./fleet-chain');return {...actual,fleetTurn:vi.fn()};});
vi.mock('./srodowisko',()=>({stanLancucha:vi.fn(),plikiLancucha:vi.fn(),artefakt:vi.fn()}));
vi.mock('./assets',()=>({saveAsset:vi.fn()}));
vi.mock('./instagram-screenshot',async()=>{const actual=await vi.importActual<any>('./instagram-screenshot');return {...actual,instagramScreens:vi.fn().mockResolvedValue([])};});
vi.mock('./db',()=>({baza:()=>({query:vi.fn().mockResolvedValue({rows:[]})})}));
vi.mock('./instagram-login',async()=>{const actual=await vi.importActual<any>('./instagram-login');return {...actual,latestInstagramLogin:vi.fn().mockResolvedValue(null),recordInstagramLogin:vi.fn()};});
import {internetMediaFile,canonicalInternetUrl,socialLinks,normalizeInternetItems,collectInternetAds,internetSearchPrompt} from './internet-ads';
import {fleetTurn} from './fleet-chain';
import {stanLancucha,plikiLancucha,artefakt} from './srodowisko';
import {saveAsset} from './assets';
import {instagramScreens} from './instagram-screenshot';
import {latestInstagramLogin,recordInstagramLogin} from './instagram-login';
import {nextDownloadBatch} from '../shared/competitor';
const url='https://www.instagram.com/reel/ABC_1/';
const entry=(extra:any={})=>({url,platform:'instagram',same_brand:true,same_product:true,brand_evidence_url:'https://example.com/',...extra});
beforeEach(()=>{vi.clearAllMocks();vi.mocked(instagramScreens).mockResolvedValue([]);vi.mocked(latestInstagramLogin).mockResolvedValue(null);});
describe('publiczne źródła materiałów',()=>{
 it('usuwa powtórzone warianty adresu rolki i śledzenie',()=>{
  expect(canonicalInternetUrl('https://instagram.com/brand/reel/ABC_1/?igsh=x')).toBe(url);
  expect(normalizeInternetItems([entry(),entry({url:'https://instagram.com/brand/reel/ABC_1/?xtok=abc'})])).toHaveLength(1);
 });
 it('odrzuca niebezpieczne linki, podszyte domeny i nadmiar seedów',()=>{
  for(const link of ['http://instagram.com/a','https://instagram.com.evil.test/a','https://localhost/a','javascript:alert(1)'])expect(()=>socialLinks(link)).toThrow();
  expect(()=>socialLinks(Array(11).fill(url).join('\n'))).toThrow();
  expect(socialLinks(url)).toEqual([url]);
 });
 it('nie przypisuje obcej marki, innych produktów ani płatnej emisji bez źródła',()=>{
  expect(normalizeInternetItems([entry({same_brand:false}),entry({same_product:false})])).toEqual([]);
  const [x]=normalizeInternetItems([entry({paid_confirmed:true,description:'Nie oglądano',media_file:'../secrets.mp4',metrics:{likes:1,views:-3}})]);
  expect(x.paid_confirmed).toBe(false);expect(x.description).toBe('');expect(x.media_file).toBeNull();expect(x.metrics.views).toBeNull();
 });
});
it('nowe szukanie ma mały kontekst bez researchu i tajnych danych poprzednich etapów',()=>{
 const prompt=internetSearchPrompt({input:{product:{name:'Robe',brand_name:'Warmhood',evidence:{}},previous:{research:'SECRET'},options:{internet_links:[url]}}});
 expect(prompt).not.toContain('SECRET');expect(prompt).toContain(url);
});
it('screen: przekazuje tylko screen do jednej sesji, nie używa web_search i odrzuca filmy innego autora',async()=>{
 const screen={asset_id:'screen',file_id:'input-file',path:'wejscie/instagram-screen-1.png'};
 vi.mocked(instagramScreens).mockResolvedValue([screen]);
 vi.mocked(fleetTurn).mockResolvedValue({sesja:'env',przebieg:'run',odpowiedz:JSON.stringify({source_account:{handle:'ourbrand',profile_url:'https://www.instagram.com/ourbrand/',screenshot_asset_id:'screen',confidence:'high',visible_on_screenshot:true,verified_product:true},items:[entry({author_handle:'other'}),entry({url:'https://www.instagram.com/reel/OURS/',author_handle:'ourbrand',metrics:{views:120000}})]}),call_id:'call',kosztUsd:null});
 const result=await collectInternetAds({id:'s',product_id:'p',input:{product:{name:'Gift'},previous:{research:'PRIVATE_RESEARCH'},options:{ads_instagram_screenshot:true}}},{progress:vi.fn(),shuttingDown:()=>false} as any,{ads:[]});
 expect(result.internet.source_account.handle).toBe('ourbrand');expect(result.internet.items).toHaveLength(1);
 const body=vi.mocked(fleetTurn).mock.calls[0][2].execution!.request_body;
 // Cała siatka Rolki i pobranie plików: średni wysiłek, 30 minut, Chrome z zalogowanym Instagramem.
 expect(body).toMatchObject({effort:'medium',timeout_sec:1800,worker_id:'worker-1',web_search:false,files:[{file_id:'input-file',path:screen.path}],mcp:{presets:[]}});
 expect(body.prompt).not.toContain('PRIVATE_RESEARCH');expect(body.prompt).toContain('DO 5');
});
it('screen: nieczytelne konto nie tworzy reklam z przypadkowych wyników',async()=>{
 vi.mocked(instagramScreens).mockResolvedValue([{asset_id:'screen',file_id:'file',path:'wejscie/instagram-screen-1.png'}]);
 vi.mocked(fleetTurn).mockResolvedValue({sesja:'env',przebieg:'run',odpowiedz:JSON.stringify({source_account:null,items:[entry({author_handle:'guess'})]}),call_id:'call',kosztUsd:null});
 const result=await collectInternetAds({id:'s',product_id:'p',input:{options:{ads_instagram_screenshot:true}}},{progress:vi.fn(),shuttingDown:()=>false} as any,{ads:[]});
 expect(result.ads).toEqual([]);expect(result.internet.needs_profile_link).toBe(true);expect(result.internet.items).toEqual([]);
 expect(saveAsset).not.toHaveBeenCalled();
});
it('uruchamia jedno izolowane low i zapisuje link mimo braku możliwości pobrania',async()=>{
 vi.mocked(fleetTurn).mockResolvedValue({sesja:'env',przebieg:'run',odpowiedz:JSON.stringify({items:[entry()],limitations:['Wymaga logowania']}),call_id:'call',kosztUsd:null});
 vi.mocked(stanLancucha).mockResolvedValue({przebieg:'run',przebiegi:['run'],pliki:[]} as any);vi.mocked(plikiLancucha).mockResolvedValue(new Map());
 const deps={progress:vi.fn(),shuttingDown:()=>false} as any;
 const result=await collectInternetAds({id:'s',product_id:'p',input:{product:{name:'Robe'},options:{}}},deps,{ads:[{id:123}],warnings:[]});
 expect(result.ads).toHaveLength(1);expect(result.internet.items).toHaveLength(1);expect(result.internet.complete).toBe(false);
 const opts=vi.mocked(fleetTurn).mock.calls[0][2];expect(opts.execution?.request_body).toMatchObject({model:'gpt-6.1-sol',effort:'medium',browser:true,worker_id:'worker-1',mcp:{presets:[]}});
 expect(saveAsset).not.toHaveBeenCalled();
});
it('przyjmuje rzeczywisty plik, deduplikuje linki i nie zamienia HTML logowania w film',async()=>{
 vi.mocked(fleetTurn).mockResolvedValue({sesja:'env',przebieg:'run',odpowiedz:JSON.stringify({items:[entry({media_file:'wynik/d1000001-0000-4000-8000-000000000001/internet-media/a.mp4'}),entry({url:'https://www.tiktok.com/@brand/video/123',media_file:'internet-media/b.mp4'})]}),call_id:'call',kosztUsd:null});
 vi.mocked(stanLancucha).mockResolvedValue({przebieg:'run',przebiegi:['run'],pliki:[]} as any);
 vi.mocked(plikiLancucha).mockResolvedValue(new Map([['internet-media/a.mp4','run'],['internet-media/b.mp4','run']]));
 vi.mocked(artefakt).mockResolvedValueOnce(new Response(Buffer.from([0,0,0,24,...Buffer.from('ftypisom'),0,0,0,1]))).mockResolvedValueOnce(new Response('<html>Log in</html>'));
 vi.mocked(saveAsset).mockResolvedValue({id:'asset'} as any);
 const result=await collectInternetAds({id:'s',product_id:'p',input:{product:{name:'Robe'}}},{progress:vi.fn(),shuttingDown:()=>false} as any,{ads:[]});
 expect(result.ads).toHaveLength(1);expect(result.ads[0].media_asset_ids).toEqual(['asset']);expect(result.internet.items[1].missing).toContain('nie jest filmem');
 expect(saveAsset).toHaveBeenCalledTimes(1);
});

it('accepts the actual exported run-directory prefix without permitting arbitrary paths',()=>{
 const prefix='wynik/d1000001-0000-4000-8000-000000000001/';
 expect(internetMediaFile(prefix+'internet-media/warmhood-store-0.mp4')).toBe('internet-media/warmhood-store-0.mp4');
 for(const raw of [prefix+'../secret.mp4',prefix+'internet-media/../../secret.mp4','/tmp/internet-media/a.mp4','wynik/other/internet-media/a.mp4','internet-media/a.mp4/../secret'])expect(internetMediaFile(raw)).toBeNull();
 const [item]=normalizeInternetItems([entry({media_file:prefix+'internet-media/warmhood-store-0.mp4'})]);
 expect(item.media_file).toBe('internet-media/warmhood-store-0.mp4');
});
it('does not report an agent download as a file received by the application',async()=>{
 vi.mocked(fleetTurn).mockResolvedValue({sesja:'env',przebieg:'run',odpowiedz:JSON.stringify({items:[entry()],summary:'Pobrano 4 filmy'}),call_id:'call',kosztUsd:null});
 const result=await collectInternetAds({id:'s',product_id:'p',input:{product:{name:'Robe'}}},{progress:vi.fn(),shuttingDown:()=>false} as any,{ads:[]});
 expect(result.internet.summary).toContain('odebrano 0 plików');expect(result.internet.summary).not.toContain('Pobrano 4');
});

it('materiały internetowe: najpierw najbardziej viralowe (wyświetlenia, potem polubienia), bez danych na końcu',()=>{
 const items=normalizeInternetItems([
  entry({url:'https://www.instagram.com/reel/A1/',metrics:{views:null,likes:null}}),
  entry({url:'https://www.instagram.com/reel/B2/',metrics:{views:5000,likes:10}}),
  entry({url:'https://www.instagram.com/reel/C3/',metrics:{views:120000,likes:3}}),
  entry({url:'https://www.instagram.com/reel/D4/',metrics:{views:5000,likes:900}}),
 ]);
 expect(items.map((i:any)=>i.url.split('/')[4])).toEqual(['C3','D4','B2','A1']);
});
it('screen: odbiera najwyżej 5 obejrzanych filmów, nie przyjmuje miniatury i nie deklaruje płatnej emisji',async()=>{
 vi.mocked(instagramScreens).mockResolvedValue([{asset_id:'screen',file_id:'file',path:'wejscie/instagram-screen-1.png'}]);
 const items=Array.from({length:7},(_,i)=>entry({url:`https://www.instagram.com/reel/OURS${i}/`,author_handle:'ourbrand',viewed:true,media_file:`internet-media/film${i}.mp4`,metrics:{views:10000-i},paid_confirmed:true,ad_library_url:'https://www.facebook.com/ads/library/?id=123'}));
 vi.mocked(fleetTurn).mockResolvedValue({sesja:'env',przebieg:'run',odpowiedz:JSON.stringify({source_account:{handle:'ourbrand',profile_url:'https://www.instagram.com/ourbrand/',screenshot_asset_id:'screen',confidence:'high',visible_on_screenshot:true,verified_product:true},items}),call_id:'call',kosztUsd:null});
 vi.mocked(stanLancucha).mockResolvedValue({przebieg:'run',przebiegi:['run'],pliki:[]} as any);
 vi.mocked(plikiLancucha).mockResolvedValue(new Map(items.map(i=>[i.media_file,'run'])));
 vi.mocked(artefakt).mockImplementation(async(_run,file)=>new Response(file.endsWith('film0.mp4')?Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]):Buffer.from([0,0,0,24,...Buffer.from('ftypisom'),0,0,0,1])));
 vi.mocked(saveAsset).mockImplementation(async(_p,_s,asset)=>({id:asset.name}) as any);
 const result=await collectInternetAds({id:'s',product_id:'p',input:{options:{ads_instagram_screenshot:true}}},{progress:vi.fn(),shuttingDown:()=>false} as any,{ads:[]});
 expect(artefakt).toHaveBeenCalledTimes(5);expect(saveAsset).toHaveBeenCalledTimes(4);
 expect(result.internet.items[0].missing).toContain('nie jest oryginalnym filmem');
 expect(result.internet.items.every((i:any)=>!i.paid_confirmed&&i.ad_library_url===null)).toBe(true);
 expect(result.ads).toHaveLength(4);
});

it('adres pliku rolki do pobrania przez aplikację: tylko HTTPS na CDN Instagrama albo Facebooka',async()=>{
 const {instagramVideoUrl}=await import('./internet-ads');
 expect(instagramVideoUrl('https://scontent-waw2-2.cdninstagram.com/o1/v/t2/f2/m86/A.mp4?_nc_cat=102&oe=1')).toBe('https://scontent-waw2-2.cdninstagram.com/o1/v/t2/f2/m86/A.mp4?_nc_cat=102&oe=1');
 expect(instagramVideoUrl('https://video.xx.fbcdn.net/v/t42/a.mp4')).toBe('https://video.xx.fbcdn.net/v/t42/a.mp4');
 for(const bad of ['http://scontent.cdninstagram.com/a.mp4','https://evil.test/cdninstagram.com/a.mp4','https://cdninstagram.com.evil.test/a.mp4','blob:https://www.instagram.com/x',null])expect(instagramVideoUrl(bad)).toBeNull();
});

// „Pobierz pliki” z zapisanych linków (każde kliknięcie nie może brać tej samej dziesiątki).
describe('„Pobierz pliki”: tylko wskazane linki, trwała próba i powód przy każdym linku',()=>{
 const reel=(code:string)=>`https://www.instagram.com/reel/${code}/`,tt=(id:string)=>`https://www.tiktok.com/@warmhood_demo/video/${id}`;
 const saved=(url:string,extra:any={})=>({url,platform:url.includes('tiktok')?'tiktok':'instagram',title:'Comment “Warmhood” if you want one',same_brand:true,same_product:true,brand_evidence_url:'https://www.instagram.com/warmhood_demo/',
  brand_evidence:'Profil marki',metrics:{views:null,likes:null,comments:null},media_file:null,video_url:null,viewed:false,description:'',missing:'Nie pobrano; próba dla rolki tego konta zwróciła nieobsługiwany blob.',media_asset_ids:[],...extra});
 const storeAd={id:'internet-store',source:'internet',platform:'store',media_asset_ids:['store-file'],share_url:'https://warmhood.example/cdn/shop/files/pc-reel-1.webm'};
 const base=()=>({ads:[storeAd],warnings:[],internet:{items:[saved('https://warmhood.example/cdn/shop/files/pc-reel-1.webm',{platform:'store',media_asset_ids:['store-file']}),
  saved(reel('AAA')),saved(reel('BBB'),{metrics:{views:52000,likes:null,comments:null},download:{attempts:1,at:'2026-10-30T10:00:00Z',session:'old',ok:false}}),saved(tt('111')),saved(tt('222')),saved(tt('333'),{metrics:{views:9000,likes:null,comments:null}})]}});
 const session=(links:string[])=>({id:'dl',product_id:'p',input:{product:{name:'Szlafrok',evidence:{brand:{query:'https://warmhood.example'}}},previous:{research:'TAJNE'},options:{ads_gethookd:false,ads_internet:true,internet_download:true,internet_links:links}}});
 it('link do profilu bez polecenia pobrania zachowuje pełne wyszukiwanie z internetu',async()=>{
  const s=session(['https://www.instagram.com/warmhood_demo/']);s.input.options.internet_download=false;
  vi.mocked(fleetTurn).mockResolvedValue({sesja:'env',przebieg:'run',call_id:'call',kosztUsd:null,odpowiedz:JSON.stringify({items:[]})});
  await collectInternetAds(s,{progress:vi.fn(),shuttingDown:()=>false} as any,base());
  const body=vi.mocked(fleetTurn).mock.calls[0][2].execution!.request_body;
  expect(body.web_search).toBe(true);expect(body.prompt).toContain('znajdź publiczne filmy');expect(body.prompt).not.toContain('POBIERZ ORYGINALNE PLIKI');
 });
 it('pobiera wskazane pliki bez dalszego szukania; każdy link dostaje próbę z plikiem albo powodem, a kolejna paczka bierze następne',async()=>{
  vi.mocked(fleetTurn).mockResolvedValue({sesja:'env',przebieg:'run',call_id:'call',kosztUsd:null,odpowiedz:JSON.stringify({instagram:{logged_in:true,username:'ig.operator.01',blocker:null},
   items:[{url:reel('AAA'),platform:'instagram',media_file:'internet-media/AAA.mp4',viewed:true,description:'Dziewczyna w szlafroku'},
    {url:reel('BBB')+'?igsh=x',platform:'instagram',media_file:null,missing:'Konto jest prywatne.',missing_code:'private'},
    {url:tt('111'),platform:'tiktok',same_product:false,missing:'Inny produkt'}],summary:'Pobrano 1 plik'})});
  vi.mocked(stanLancucha).mockResolvedValue({przebieg:'run',przebiegi:['run'],pliki:[]} as any);
  vi.mocked(plikiLancucha).mockResolvedValue(new Map([['internet-media/AAA.mp4','run']]));
  vi.mocked(artefakt).mockResolvedValue(new Response(Buffer.from([0,0,0,24,...Buffer.from('ftypisom'),0,0,0,1])));
  vi.mocked(saveAsset).mockResolvedValue({id:'file-AAA'} as any);
  const links=[reel('AAA'),reel('BBB'),tt('111'),tt('222')];
  const result=await collectInternetAds(session(links),{progress:vi.fn(),shuttingDown:()=>false} as any,base());
  // Jedno zlecenie (bez poprawki virali), bez wyszukiwarki, w Chrome z zalogowanym Instagramem; bez researchu w poleceniu.
  expect(fleetTurn).toHaveBeenCalledTimes(1);
  const body=vi.mocked(fleetTurn).mock.calls[0][2].execution!.request_body;
  expect(body).toMatchObject({web_search:false,worker_id:'worker-1',effort:'medium'});
  expect(body.prompt).toContain('POBIERZ ORYGINALNE PLIKI 4 WSKAZANYCH FILMÓW');expect(body.prompt).toContain('Nie szukaj nowych materiałów');expect(body.prompt).toContain('missing_code');
  expect(body.prompt).not.toContain('TAJNE');expect(body.prompt).not.toContain('Wyświetlenia widać tylko');
  expect(recordInstagramLogin).toHaveBeenCalledWith(expect.objectContaining({logged_in:true,blocker:null}));
  const by=new Map<string,any>(result.internet.items.map((i:any)=>[i.url,i]));
  expect(by.get(reel('AAA'))).toMatchObject({media_asset_ids:['file-AAA'],missing:'',download:{attempts:1,session:'dl',ok:true}});
  expect(by.get(reel('BBB'))).toMatchObject({missing_code:'private',missing:'Konto jest prywatne.',metrics:{views:52000},brand_evidence_url:'https://www.instagram.com/warmhood_demo/',download:{attempts:2,ok:false}});
  expect(by.get(tt('111'))).toMatchObject({missing_code:'other_product',media_asset_ids:[],download:{attempts:1,ok:false}});
  expect(by.get(tt('222'))).toMatchObject({missing_code:'other',missing:'Agent nie zwrócił tego linku w tej próbie.',download:{attempts:1}});
  // Link spoza paczki zostaje nietknięty, plik sklepu i jego reklama zostają; nowy plik to nowa reklama.
  expect(by.get(tt('333'))!.download).toBeUndefined();
  expect(result.ads.map((a:any)=>a.media_asset_ids[0])).toEqual(['store-file','file-AAA']);
  expect(result.ads.every((a:any)=>a.paid_confirmed!==true)).toBe(true);
  const rest=result.internet.items.filter((i:any)=>!i.media_asset_ids.length).map((i:any)=>({url:i.url,platform:i.platform,attempts:i.download?.attempts??0,failure:i.missing_code==='private'?'private':i.missing_code==='other_product'?'other_product':'retry',views:i.metrics?.views??null}));
  expect(nextDownloadBatch(rest).urls).toEqual([tt('333'),tt('222')]);
 });
 it('ostatnio zgłoszone wylogowanie Instagrama: pobieranie nie rusza (bez kosztu); same TikToki ruszają',async()=>{
  vi.mocked(latestInstagramLogin).mockResolvedValue({state:'blocked',logged_in:false,username:null,blocker:'login_required',note:null,source:'check',checked_at:new Date()} as any);
  await expect(collectInternetAds(session([reel('AAA'),tt('111')]),{progress:vi.fn(),shuttingDown:()=>false} as any,base())).rejects.toThrow(/wymaga zalogowania.*Pobierania nie uruchomiono\./);
  expect(fleetTurn).not.toHaveBeenCalled();
  vi.mocked(fleetTurn).mockResolvedValue({sesja:'env',przebieg:'run',call_id:'call',kosztUsd:null,odpowiedz:JSON.stringify({items:[]})});
  const result=await collectInternetAds(session([tt('111')]),{progress:vi.fn(),shuttingDown:()=>false} as any,base());
  expect(fleetTurn).toHaveBeenCalledTimes(1);expect(result.internet.items.find((i:any)=>i.url===tt('111')).download.attempts).toBe(1);
 });
 it('wylogowanie zgłoszone w przebiegu to jawna blokada etapu, a linki zostają z powodem',async()=>{
  vi.mocked(fleetTurn).mockResolvedValue({sesja:'env',przebieg:'run',call_id:'call',kosztUsd:null,odpowiedz:JSON.stringify({instagram:{logged_in:false,username:null,blocker:'login_required'},
   items:[{url:reel('AAA'),platform:'instagram',missing:'Strona logowania',missing_code:'login_required'}]})});
  const result=await collectInternetAds(session([reel('AAA')]),{progress:vi.fn(),shuttingDown:()=>false} as any,base());
  expect(result.instagram_blocked).toMatchObject({blocker:'login_required'});expect(result.instagram_blocked.message).toContain('wymaga zalogowania');
  expect(result.internet.items.find((i:any)=>i.url===reel('AAA'))).toMatchObject({missing_code:'login_required',download:{attempts:1,ok:false}});
  expect(result.ads).toHaveLength(1);
 });
});
