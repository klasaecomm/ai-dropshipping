// Wybór rolek według wyświetleń z kafelków zakładki Rolki: najbardziej viralowe, nie najsłabsze.
import {expect,it} from 'vitest';
import {parseCount,scanTiles,viralGap,instagramReelsTechnique,IG_VIDEO_CODE,IG_DOWNLOAD_CODE} from './instagram-technique';

it('liczby z kafelków Instagrama (także z twardą spacją) i z angielskiego interfejsu',()=>{
 expect(['2,5 mln','326 tys.','17,9 tys.','4874','3 101','1.2M','83K','4.873','',null,'brak'].map(parseCount))
  .toEqual([2500000,326000,17900,4874,3101,1200000,83000,4873,null,null,null]);
 expect(parseCount(36000)).toBe(36000);
});
it('próba creator.sample: wybór najnowszych zamiast viralowych wraca do agenta z listą najlepszych',()=>{
 const scan=scanTiles([{url:'https://www.instagram.com/creator.sample/reel/DemoReelA01/',label:'3101'},{url:'https://www.instagram.com/creator.sample/reel/DemoReelB02/',label:'326 tys.'},
  {url:'https://www.instagram.com/creator.sample/reel/DemoReelC03/',label:'83 tys.'},{url:'https://www.instagram.com/creator.sample/reel/VIRAL/',label:'2,5 mln'},{url:'https://www.instagram.com/creator.sample/reel/B36/',views:36000},
  {url:'https://www.instagram.com/creator.sample/reel/B17/',label:'17,9 tys.'},{url:'https://www.instagram.com/creator.sample/reel/DemoReelA01/?igsh=1',label:'3101'}]);
 expect(scan).toHaveLength(6);
 const weak=[{url:'https://www.instagram.com/creator.sample/reel/DemoReelA01/'}];
 expect(viralGap(weak,scan).map(t=>t.views)).toEqual([2500000,326000,83000,36000,17900]);
 // Najbardziej viralowe wybrane albo odrzucone z powodem (inny produkt) — wybór zgodny.
 const top=['VIRAL','DemoReelB02','DemoReelC03','B36'].map(k=>({url:`https://www.instagram.com/reel/${k}/`}));
 expect(viralGap(top,scan,['https://www.instagram.com/creator.sample/reel/B17/'])).toEqual([]);
 expect(viralGap(weak,[])).toEqual([]);
});
it('instrukcja agenta: kafelki zakładki Rolki i pobranie MP4 w jednym wywołaniu js',()=>{
 const t=instagramReelsTechnique(5);
 expect(t).toContain('https://www.instagram.com/<konto>/reels/');expect(t).toContain("body.press('End'");expect(t).toContain('waitForTimeout(2500)');expect(t).toContain('DOKŁADNIE tym kodem');
 // Plik pobiera aplikacja z video_url (agent miał adres, ale nie zapisał pliku).
 expect(t).toContain(IG_DOWNLOAD_CODE);expect(t).toContain('adresu MP4 nie przepisuj ręcznie');expect(t).toContain("mkdir -p 'wynik/<run_id>' && cd 'wynik/<run_id>' && pwd -P");expect(t).toContain("ls -l 'wynik/<run_id>/internet-media'");expect(t).not.toContain('PowerShell');expect(t).toContain('profile_scan');
 // Wyrażenie z próby na worker-2 wyciąga adres z treści skryptu strony rolki.
 const fn=new Function('document',`return (${IG_VIDEO_CODE.replace(/^await t\.playwright\.evaluate\(/,'').replace(/\)$/,'')})()`);
 const doc={scripts:[{textContent:'{"items":[{"video_versions":[{"type":101,"width":720,"url":"https:\\/\\/scontent.cdninstagram.com\\/v\\/t50.mp4?efg=a&oe=b"}]}]}'}]};
 expect(fn(doc)).toBe('https://scontent.cdninstagram.com/v/t50.mp4?efg=a&oe=b');
});

it('kod pobrania rolek działa: adres MP4 ze strony → fetch → plik w wynik/internet-media, bez przepisywania adresu',async()=>{
 const written:Record<string,number>={};const fetched:string[]=[];const out:string[]=[];
 const page=(code:string)=>({scripts:[{textContent:code==='MISS'?'{}':`{"video_versions":[{"url":"https:\\/\\/scontent.cdninstagram.com\\/v\\/${code}.mp4?oe=1"}]}`}]});
 let current='';
 const tab={goto:async(url:string)=>{current=url.match(/reel\/([^/]+)/)![1];},playwright:{waitForTimeout:async()=>{},evaluate:async(fn:any)=>{const g:any=globalThis;const prior=g.document;g.document=page(current);try{return fn();}finally{g.document=prior;}}}};
 const fs={mkdirSync:()=>{},writeFileSync:(p:string,b:Buffer)=>{written[p]=b.length;}};
 // Pełna ścieżka katalogu wyników z PowerShell (Windows, z ukośnikami wstecznymi): narzędzie js ma inny katalog roboczy.
 const code=IG_DOWNLOAD_CODE.replace(`await import('node:fs')`,'__fs').replace('<KATALOG WYNIKÓW>','E:\\srodowisko\\sessions\\s1\\wynik\\r1').replace(`['<adres rolki 1>', '<adres rolki 2>']`,`['https://www.instagram.com/creator.sample/reel/VIRAL/','https://www.instagram.com/creator.sample/reel/MISS/']`);
 const run=new Function('cua','__fs','fetch','nodeRepl','Buffer',`return (async()=>{${code}})()`);
 await run({getTab:async()=>tab},fs,async(u:string)=>{fetched.push(u);return {ok:true,status:200,arrayBuffer:async()=>new ArrayBuffer(200_000)};},{write:(x:string)=>out.push(x)},Buffer);
 expect(fetched).toEqual(['https://scontent.cdninstagram.com/v/VIRAL.mp4?oe=1']);
 expect(written).toEqual({'E:/srodowisko/sessions/s1/wynik/r1/internet-media/VIRAL.mp4':200000});
 expect(JSON.parse(out[0])).toEqual([{url:'https://www.instagram.com/creator.sample/reel/VIRAL/',media_file:'internet-media/VIRAL.mp4',status:200,bytes:200000},{url:'https://www.instagram.com/creator.sample/reel/MISS/',media_file:null,status:null,bytes:0}]);
});
