// Instagram w zalogowanym Chrome maszyny (Browser Use): jak odczytać wyświetlenia i pobrać oryginalny plik rolki. Sprawdzone
// Agent bez tej techniki brał najsłabsze filmy, omijał virale i nie pobierał plików: zakładka
// Rolki pokazuje wyświetlenia na kafelkach (325 tys., 83 tys., …), a strona rolki ma w skryptach video_versions z adresem MP4
// z dźwiękiem; fetch i node:fs w cua_repl pobierają go do katalogu wyników przebiegu podanego pełną ścieżką (próba: rolka 2,5 mln,
// 3,2 MB, bez przepisywania adresu).

/** Zbiera wszystkie kafelki zakładki Rolki. Siatka doładowuje się dopiero po chwili od przewinięcia: przy 1,2 s czekania agent
 *  zobaczył 12 z 15 kafelków i ominął rolkę z 2,5 mln, przy 1,8 s — wszystkie 15; dajemy zapas. */
export const IG_SCAN_CODE=`const t = await cua.getTab('<ID KARTY>', { browser: '1' }); const body = t.playwright.locator('body'); const seen = new Map(); let still = 0;
for (let i = 0; i < 80 && still < 5; i++) {
  const cur = await t.playwright.evaluate(() => [...document.querySelectorAll('a[href*="/reel/"]')].map(a => ({ url: a.href.split('?')[0], label: (a.innerText || '').trim() })));
  const before = seen.size; for (const c of cur) if (!seen.has(c.url)) seen.set(c.url, c);
  still = seen.size === before ? still + 1 : 0;
  await body.press('End', { timeoutMs: 5000 }); await t.playwright.waitForTimeout(2500);
}
nodeRepl.write(JSON.stringify([...seen.values()]));`;
/** Adres oryginalnego MP4 z otwartej strony rolki. */
export const IG_VIDEO_CODE=`await t.playwright.evaluate(() => { const s = [...document.scripts].map(x => x.textContent || '').join('\\n'); const m = s.match(/"video_versions":\\[\\{[^\\]]*?"url":"(https:[^"]+)"/); return m ? JSON.parse('"' + m[1] + '"') : null; })`;
/**
 * Pobranie wybranych rolek w jednym wywołaniu js (fetch i node:fs działają w cua_repl): adres MP4 (~1000 znaków) nie przechodzi
 * przez model — przepisany ręcznie był ucinany do ~460 znaków i CDN odpowiadał 403. wynik/ to katalog wyników przebiegu.
 */
export const IG_DOWNLOAD_CODE=`const t = await cua.getTab('<ID KARTY>', { browser: '1' }); const fs = await import('node:fs'); const dir = String.raw\`<KATALOG WYNIKÓW>\`.replace(/\\\\/g, '/') + '/internet-media'; fs.mkdirSync(dir, { recursive: true }); const out = [];
for (const url of ['<adres rolki 1>', '<adres rolki 2>']) {
  await t.goto(url); await t.playwright.waitForTimeout(3000);
  const u = ${IG_VIDEO_CODE};
  const code = url.match(/\\/(?:reel|p|tv)\\/([A-Za-z0-9_-]+)/)[1]; let bytes = 0, status = null;
  if (u) { const r = await fetch(u); status = r.status; if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); fs.writeFileSync(\`\${dir}/\${code}.mp4\`, b); bytes = b.length; } }
  out.push({ url, media_file: bytes > 100000 ? \`internet-media/\${code}.mp4\` : null, status, bytes });
}
nodeRepl.write(JSON.stringify(out));`;

/** Pobranie plików wskazanych rolek do wyników przebiegu — wspólne dla szukania virali i dla „Pobierz pliki” z zapisanych linków. */
export const IG_FILES_TECHNIQUE=`- Pliki wybranych rolek: aplikacja dostaje tylko pliki z katalogu wynik/<run_id>/ TEGO przebiegu (identyfikator przebiegu jest w notce środowiska na końcu polecenia). Najpierw w terminalu odczytaj jego pełną ścieżkę: mkdir -p 'wynik/<run_id>' && cd 'wynik/<run_id>' && pwd -P. Narzędzie js ma inny katalog roboczy — ścieżka względna trafiłaby poza wyniki; tak zginęło 5 pobranych rolek 2026-10-28. Potem pobierz je DOKŁADNIE tym kodem w jednym wywołaniu js — podstaw identyfikator karty, tę ścieżkę i adresy wybranych rolek; adresu MP4 nie przepisuj ręcznie (jest długi i ucięty nie działa):
${IG_DOWNLOAD_CODE}
  Sprawdź w terminalu, że pliki są na miejscu: ls -l 'wynik/<run_id>/internet-media'. W items podaj media_file z wyniku tego kodu. Nie pobieraj rolki przez downloadMedia (na filmie kończy się błędem blob). Gdy media_file wyszło null, zachowaj link i podaj status w missing.`;
/** Instrukcja dla agenta: wybór według wyświetleń z kafelków i pobranie plików rolek. */
export function instagramReelsTechnique(limit=5){
 return `INSTAGRAM — WYŚWIETLENIA I PLIKI (sprawdzone w tym Chrome):
- Wyświetlenia widać tylko na kafelkach zakładki Rolki profilu. Otwórz https://www.instagram.com/<konto>/reels/ i zbierz WSZYSTKIE kafelki DOKŁADNIE tym kodem — podstaw tylko identyfikator swojej karty, nie skracaj czekania ani liczby przewinięć (krótsze czekanie gubi najstarsze, często najbardziej viralowe rolki); wywołaniu daj timeout_ms 300000:
${IG_SCAN_CODE}
- Wybieraj według WYŚWIETLEŃ z kafelków, od największych (np. 2,5 mln, 325 tys., 83 tys.) — nie najnowsze ani pierwsze z góry siatki. Polubienia z widoku rolki nie zastępują wyświetleń. Najbardziej viralowe rolki obejrzyj i weź do ${limit} różnych z TYM produktem; rolki innych produktów marki pomiń.
${IG_FILES_TECHNIQUE}
- W wyniku podaj profile_scan: wszystkie zebrane kafelki konta [{"url":"…","views":liczba}] (2,5 mln = 2500000, 325 tys. = 325000, nieczytelne = null).`;
}

/** „2,5 mln”, „325 tys.”, „4873”, „1.2M”, „83K” → liczba; nieczytelne → null. */
export function parseCount(value:unknown):number|null{
 if(typeof value==='number')return Number.isFinite(value)&&value>=0?Math.round(value):null;
 // „3 101” — spacja jako separator tysięcy.
 const text=String(value??'').toLowerCase().replace(/\s+/g,' ').trim().replace(/(\d) (?=\d{3}\b)/g,'$1');
 const m=text.match(/(\d+(?:[.,]\d+)?)\s*(mln|mld|tys\.?|k|m|b)?/);if(!m)return null;
 const n=Number(m[1].replace(',','.'));if(!Number.isFinite(n))return null;
 const mult=!m[2]?1:/^(mln|m)$/.test(m[2])?1e6:/^(mld|b)$/.test(m[2])?1e9:1e3;
 // „4 873” albo „4.873” bez jednostki to tysiące zapisane z separatorem, nie ułamek.
 if(!m[2]&&/[.,]\d{3}$/.test(m[1]))return Number(m[1].replace(/[.,]/g,''));
 return Math.round(n*mult);
}
const reelKey=(url:unknown)=>String(url??'').match(/\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/)?.[1]??null;
export type ScanTile={url:string;views:number|null};
/** Kafelki z raportu agenta (views albo label), bez duplikatów. */
export function scanTiles(raw:unknown):ScanTile[]{
 const byKey=new Map<string,ScanTile>();
 for(const t of Array.isArray(raw)?raw.slice(0,400):[]){const key=reelKey(t?.url);if(!key)continue;
  const views=parseCount(t?.views??t?.label);const prior=byKey.get(key);
  if(!prior||(prior.views==null&&views!=null))byKey.set(key,{url:`https://www.instagram.com/reel/${key}/`,views});}
 return [...byKey.values()];
}
/**
 * Rolki konta z większą liczbą wyświetleń niż najsłabsza wybrana (albo niewybrane, gdy wybrano mniej niż limit), których agent
 * nie wziął i nie odrzucił z powodem. Pusta lista = wybór zgodny z wyświetleniami.
 */
export function viralGap(chosen:{url:string}[],scan:ScanTile[],rejected:string[]=[],limit=5){
 const picked=new Set(chosen.map(c=>reelKey(c.url)).filter(Boolean));const skip=new Set(rejected.map(reelKey).filter(Boolean));
 const top=scan.filter(t=>t.views!=null).sort((a,b)=>b.views!-a.views!).slice(0,limit);
 return top.filter(t=>!picked.has(reelKey(t.url))&&!skip.has(reelKey(t.url)));
}
export const viralGapMessage=(gap:ScanTile[])=>`Na koncie są rolki z większą liczbą wyświetleń niż wybrane: ${gap.map(t=>`${t.url} (${t.views!.toLocaleString('pl-PL')} wyświetleń)`).join(', ')}. Obejrzyj je: jeśli pokazują TEN produkt, pobierz ich pliki i dołącz je zamiast słabszych (najwięcej wyświetleń najpierw); jeśli to inny produkt, wpisz ich adresy w rejected_reels z powodem. Potem oddaj pełny wynik ponownie (z profile_scan i wszystkimi plikami).`;
