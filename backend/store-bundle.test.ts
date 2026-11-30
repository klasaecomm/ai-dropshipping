import {describe,expect,it} from 'vitest';
import {validateBundle,acceptReview,safeEvidenceName,reviewChecks} from './store-bundle';

const file=(path:string,bytes:Buffer)=>({path,base64:bytes.toString('base64')});
describe('paczka sklepu',()=>{
 it('przyjmuje duży plik (film) bez przepełnienia stosu przy sprawdzaniu base64',()=>{
  const video=Buffer.alloc(30*1024*1024,7);
  const bundle=validateBundle({version:1,files:[file('index.html',Buffer.from('<html></html>')),file('assets/film.mp4',video)]});
  expect(bundle.files.find(f=>f.path==='assets/film.mp4')!.bytes.length).toBe(video.length);
 });
 it('notatka agenta o zmianach nie ma limitu ani formatu — nie zatrzymuje sklepu',()=>{
  const html=file('index.html',Buffer.from('<html></html>'));
  expect(validateBundle({version:1,files:[html],summary:'x'.repeat(200_000)}).summary).toHaveLength(200_000);
  expect(validateBundle({version:1,files:[html],summary:{lista:['a']}}).summary).toBe('');
  expect(validateBundle({version:1,files:[html]}).summary).toBe('');
 });
 it('odrzuca niekanoniczny albo uszkodzony base64',()=>{
  for(const base64 of ['YWJ','ab$c','YWJj\n','YW=j'])expect(()=>validateBundle({version:1,files:[{path:'index.html',base64}]})).toThrow('Nieprawidłowy base64');
  expect(validateBundle({version:1,files:[{path:'index.html',base64:'YWI='}]}).files[0].bytes.toString()).toBe('ab');
 });
});

describe('dowody odbioru',()=>{
 it('nazwa pliku z „@”, „+” czy polską literą jest dowodem; niebezpieczna ścieżka nie jest i nie blokuje odbioru',()=>{
  for(const ok of ['motion/page@00112233445566778899aabbccddeeff.webm','mobile-p15.5.png','evidence/koszyk (2 kolory)+róż.png','a b/c.json'])expect(safeEvidenceName(ok)).toBe(true);
  for(const bad of ['','/etc/passwd','../x.png','a/../x.png','a/./x.png','a//x.png','a\\x.png','x\u0000.png','x\n.png','evidence/'])expect(safeEvidenceName(bad)).toBe(false);
  const build='00000000-0000-4000-8000-000000000000',hash='a'.repeat(64);
  const report=(evidence:string[])=>({version:1,build_id:build,candidate_hash:hash,passed:true,issues:[],checks:reviewChecks.map(name=>({name,passed:true,evidence:name===reviewChecks[0]?evidence:['shot.png'],details:'ok'}))});
  const names=['shot.png','motion/page@5c8f.webm','../x.png'].filter(safeEvidenceName);
  // Nagranie z „@” zostaje dowodem, a zaliczony odbiór — zaliczony.
  const accepted=acceptReview(report(['motion/page@5c8f.webm']),build,hash,names);
  expect(accepted.passed).toBe(true);expect(accepted.checks[0].evidence).toEqual(['motion/page@5c8f.webm']);
  // Niebezpieczna nazwa wypada z dowodów; sprawdzenie stoi na pozostałych.
  expect(acceptReview(report(['shot.png','../x.png']),build,hash,names).checks[0]).toMatchObject({evidence:['shot.png'],missing_evidence:['../x.png']});
  // Jedyny dowód o niebezpiecznej nazwie: raport wraca do poprawki (AgentOutputRejected), nie do blokady sklepu.
  expect(()=>acceptReview(report(['../x.png']),build,hash,names)).toThrow('Brak artefaktów dowodowych');
 });
});

// Blokada środowiska odbioru (raport „nie jest to usterka kodu sklepu” nie idzie do płatnej poprawki ani limitu odbiorów): raport niesie environment_blocked i environment_problem, nigdy nie jest zaliczony.
describe('blokada środowiska odbioru w raporcie',()=>{
 const build='00000000-0000-4000-8000-000000000000',hash='b'.repeat(64);
 const base=(extra:Record<string,unknown>={})=>({version:1,build_id:build,candidate_hash:hash,passed:false,issues:[],
  checks:reviewChecks.map((name,i)=>i===0?{name,passed:true,evidence:['shot.png'],details:'ok'}:{name,passed:false,evidence:[],details:'nie sprawdzono — blokada środowiska'}),...extra});
 it('przyjmuje environment_blocked z opisem; niesprawdzone checki bez dowodów nie odrzucają raportu',()=>{
  const r=acceptReview(base({environment_blocked:true,environment_problem:'Browser Use nie udostępnia Chrome; po resecie browsers=[]'}),build,hash,['shot.png']);
  expect(r).toMatchObject({passed:false,environment_blocked:true,environment_problem:'Browser Use nie udostępnia Chrome; po resecie browsers=[]',issues:[]});
 });
 it('raport z blokadą nigdy nie jest zaliczony, nawet gdy odbiorca wpisał passed=true',()=>{
  const all=reviewChecks.map(name=>({name,passed:true,evidence:['shot.png'],details:'ok'}));
  expect(acceptReview(base({passed:true,checks:all,environment_blocked:true}),build,hash,['shot.png'])).toMatchObject({passed:false,environment_blocked:true,environment_problem:'Narzędzia odbiorcy nie pozwoliły wykonać sprawdzeń'});
  expect(acceptReview(base({passed:true,checks:all}),build,hash,['shot.png'])).toMatchObject({passed:true,environment_blocked:false});
 });
 it('raport sprzed zmiany i zapisy odbiorcy z null, tekstem albo listą są przyjmowane; długi opis jest przycinany, nie odrzuca raportu',()=>{
  expect(acceptReview(base(),build,hash,['shot.png'])).toMatchObject({passed:false,environment_blocked:false});
  expect(acceptReview(base({environment_blocked:null,environment_problem:null}),build,hash,['shot.png']).environment_blocked).toBe(false);
  expect(acceptReview(base({environment_blocked:'true',environment_problem:['Chrome padł','Computer Use: timeout']}),build,hash,['shot.png'])).toMatchObject({environment_blocked:true,environment_problem:'Chrome padł\nComputer Use: timeout'});
  expect(acceptReview(base({environment_blocked:true,environment_problem:'x'.repeat(5000)}),build,hash,['shot.png']).environment_problem).toHaveLength(2000);
  expect(()=>acceptReview(base({environment_blocked:'może'}),build,hash,['shot.png'])).toThrow('environment_blocked');
 });
});
