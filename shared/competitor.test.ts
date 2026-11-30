import { describe, expect, it } from 'vitest';
import { classifyCompetitorInput, competitorIdentity, competitorLabel, linkFailure, nameSimilarity, nextDownloadBatch, plausibleCandidates, settleAds, storePageState, withOperatorEdits } from './competitor';

describe('jedno pole „Konkurencja”: co wpisała operatorka', () => {
  it('rozpoznaje nazwę, sklep (także bez protokołu), profil, materiał i reklamę GetHookd', () => {
    expect(classifyCompetitorInput('Cosy Robe')).toEqual({ kind: 'name', name: 'Cosy Robe' });
    expect(classifyCompetitorInput('https://cosyrobe.example')).toEqual({ kind: 'store', url: 'https://cosyrobe.example/', domain: 'cosyrobe.example' });
    expect(classifyCompetitorInput('puchatek.example')).toMatchObject({ kind: 'store', domain: 'puchatek.example' });
    expect(classifyCompetitorInput('http://www.sloneczko.example/products/tunel?utm_source=x')).toMatchObject({ kind: 'store', url: 'https://www.sloneczko.example/products/tunel', domain: 'sloneczko.example' });
    expect(classifyCompetitorInput('@cosyrobe_demo')).toEqual({ kind: 'profile', platform: 'instagram', url: 'https://www.instagram.com/cosyrobe_demo/', handle: 'cosyrobe_demo' });
    expect(classifyCompetitorInput('https://www.instagram.com/kacik.demo/')).toMatchObject({ kind: 'profile', platform: 'instagram', handle: 'kacik.demo' });
    expect(classifyCompetitorInput('https://www.instagram.com/reel/ABC123/')).toMatchObject({ kind: 'material', platform: 'instagram' });
    expect(classifyCompetitorInput('https://www.tiktok.com/@cosyrobe.demo83')).toMatchObject({ kind: 'profile', platform: 'tiktok', handle: 'cosyrobe.demo83' });
    expect(classifyCompetitorInput('https://www.tiktok.com/@marka/video/7000000000000000001')).toMatchObject({ kind: 'material', platform: 'tiktok', handle: 'marka' });
    expect(classifyCompetitorInput('https://app.gethookd.ai/share/ad/900000103?signature=x')).toEqual({ kind: 'gethookd_ad', ad_id: 900000103 });
    expect(classifyCompetitorInput('https://www.aliexpress.com/item/1005090000000002.html')).toMatchObject({ kind: 'invalid' });
    expect(classifyCompetitorInput('x')).toMatchObject({ kind: 'invalid' });
  });
});

describe('marki GetHookd do wyboru po nazwie', () => {
  // Szukanie „cosy robe” dało osiem przypadkowych marek.
  const szlafrok = [{ name: 'KSIEZYC BABY', domains: ['ksiezyc.example'] }, { name: 'Cosy Cruises', domains: ['ad.doubleclick.net'] }, { name: 'Zielona Kolekcja', domains: ['zielona.example'] },
    { name: 'Beta Stores', domains: [] }, { name: 'Wzrost Ads', domains: ['zee.example'] }, { name: 'Skarbki', domains: ['tworki.example'] }, { name: 'Liventa', domains: ['noomo.example'] }, { name: 'robeandrobe.example', domains: ['robeandrobe.example'] }];
  it('odrzuca przypadkowe podobieństwa, zostawia tę samą markę zapisaną inaczej', () => {
    expect(plausibleCandidates('cosy robe', szlafrok)).toEqual([]);
    expect(plausibleCandidates('puchatek.example', [{ name: 'Puchatek Co.', domains: ['puchatek.example'] }, { name: 'Żelkowo', domains: [] }]).map(c => c.name)).toEqual(['Puchatek Co.']);
    expect(plausibleCandidates('Blask', [{ name: 'Blaskowo', domains: ['blaskowo.example'] }]).map(c => c.name)).toEqual(['Blaskowo']);
    expect(plausibleCandidates('Cosy Robe', [{ name: 'CosyRobe', domains: [] }, { name: 'Cosy Cruises', domains: [] }]).map(c => c.name)).toEqual(['CosyRobe']);
    expect(nameSimilarity('https://cosyrobe.example', 'Cosy Robe')).toBe(1);
  });
});

describe('tożsamość konkurenta z danych trzech źródeł produktu', () => {
  it('GetHookd: marka i strona produktu z reklamy źródłowej; marka wskazana przez operatorkę ma pierwszeństwo', () => {
    const product = { brand_name: 'Czystka', landing_page: 'https://czystka.example/products/pet-hair-remover', ad: { brand: { id: 900112, name: 'Czystka' } } };
    expect(competitorIdentity(product)).toMatchObject({ origin: 'gethookd', brand: { name: 'Czystka', source: 'gethookd', gethookd_id: 900112 },
      store: { url: 'https://czystka.example/products/pet-hair-remover', domain: 'czystka.example', source: 'gethookd', product_page: true }, profiles: [], missing: ['profile'] });
    const switched = competitorIdentity({ ...product, ad: { ...product.ad, competitor: { id: null, name: 'Futerko', query: 'Futerko' } } });
    expect(switched.brand).toMatchObject({ name: 'Futerko', source: 'operator', gethookd_id: null });
  });
  it('GetHookd: nazwa rekordu marki wyglądająca jak domena zostaje nazwą (Pomost.example)', () => {
    const identity = competitorIdentity({ brand_name: 'Pomost.example', landing_page: 'https://pomost.example/products/portable-cordless-tyre', ad: { brand: { id: 9000111, name: 'Pomost.example' } } });
    expect(identity.brand).toMatchObject({ name: 'Pomost.example', source: 'gethookd', gethookd_id: 9000111 });
  });
  it('dodany ręcznie z adresem w polu marki: to sklep, a marka jest brakiem (podgrzewany szlafrok)', () => {
    const product = { brand_name: 'https://cosyrobe.example', landing_page: 'https://www.aliexpress.com/item/1005090000000008.html', ad: { manual: true, brand: { id: null, name: 'https://cosyrobe.example', query: 'https://cosyrobe.example' } } };
    const identity = competitorIdentity(product);
    expect(identity).toMatchObject({ origin: 'manual', brand: { name: null }, store: { domain: 'cosyrobe.example', source: 'operator', product_page: false }, missing: ['brand', 'profile'] });
    expect(competitorLabel(identity)).toBe('cosyrobe.example');
  });
  it('ze screena: konto Instagrama to profil, nie nazwa marki (Lampka na ścianę)', () => {
    const identity = competitorIdentity({ brand_name: 'sciana.demo1', landing_page: '', ad: { manual: true, brand: { id: null, name: 'sciana.demo1', query: 'sciana.demo1' }, instagram_source: { handle: 'sciana.demo1', source: 'screenshot', confidence: 'high' } } });
    expect(identity.brand.name).toBeNull();
    expect(identity.profiles).toEqual([{ platform: 'instagram', url: 'https://www.instagram.com/sciana.demo1/', handle: 'sciana.demo1', source: 'agent' }]);
    expect(competitorLabel(identity)).toBe('@sciana.demo1');
  });
  it('agent konkurencji: marka z GetHookd, sklep i konto z jego ustaleń (domek dla kota)', () => {
    const identity = competitorIdentity({ brand_name: 'Mruczkowo Tunel dla Kota', landing_page: '', ad: { manual: true, brand: { id: 100001, name: 'Mruczkowo Tunel dla Kota', query: 'kacik.demo', store_url: 'https://sloneczko.example/products/tunel' },
      instagram_source: { handle: 'kacik.demo', source: 'competitor_agent' } } });
    expect(identity).toMatchObject({ brand: { name: 'Mruczkowo Tunel dla Kota', source: 'gethookd', gethookd_id: 100001 }, store: { url: 'https://sloneczko.example/products/tunel', source: 'agent', product_page: true } });
    expect(identity.profiles.map(p => p.handle)).toEqual(['kacik.demo']);
  });
  it('„Szukaj z AI” na Instagramie: marka, sklep potwierdzony przy wyszukiwaniu i konto marki', () => {
    const identity = competitorIdentity({ brand_name: 'Nowela', landing_page: 'https://nowela.example/products/pillow', ad: { source: 'instagram', manual: true, brand: { id: null, name: 'Nowela', query: 'Nowela' },
      instagram_source: { handle: 'nowela_demo', source: 'search_scroll' }, instagram: { store: { url: 'https://nowela.example/products/pillow', confirmed: true } } } });
    expect(identity).toMatchObject({ origin: 'instagram', brand: { name: 'Nowela', source: 'search' }, store: { domain: 'nowela.example', source: 'search' }, missing: [] });
  });
  it('części wpisane przez operatorkę wygrywają i nie mieszają się: nazwa, sklep, profil, logo', () => {
    const identity = competitorIdentity({ brand_name: null, landing_page: 'https://www.aliexpress.com/item/1.html', ad: { manual: true, brand: { id: null, name: null, query: 'cosy robe' },
      competitor_identity: { name: 'Cosy Robe', store_url: 'https://cosyrobe.example/products/cosy-robe-heated-robe', logo_asset_id: 'logo-1', profiles: [{ url: 'https://www.instagram.com/cosyrobe_demo/' }, { url: 'https://www.instagram.com/reel/X/' }] } } });
    expect(identity).toMatchObject({ brand: { name: 'Cosy Robe', source: 'operator', logo_asset_id: 'logo-1' }, store: { domain: 'cosyrobe.example', source: 'operator', product_page: true }, missing: [] });
    expect(identity.profiles.map(p => p.handle)).toEqual(['cosyrobe_demo']);
  });
});

describe('ręczne materiały i odrzucone reklamy w wyniku „Reklamy”', () => {
  const puchatek = { ads: [{ id: 900000102, media_asset_ids: ['a1'] }, { id: 900000103, media_asset_ids: ['gummy'] }], brand_id: 900108 };
  it('bez zmian operatorki wynik zostaje tym samym obiektem', () => {
    expect(withOperatorEdits(puchatek, { manual: true })).toBe(puchatek);
    expect(withOperatorEdits(null, {})).toBeNull();
  });
  it('odrzucona reklama (żelki przy fajce) znika z reklam i kopii, ale zostaje do przywrócenia; pliki operatorki są reklamami, linki — linkami', () => {
    const out = withOperatorEdits(puchatek, { excluded_ads: [{ id: '900000103' }], competitor_materials: [
      { id: 'operator-1', kind: 'file', asset_id: 'f1', media_type: 'video', format: '9:16', title: 'rolka' },
      { id: 'link-1', kind: 'link', url: 'https://www.instagram.com/reel/X/', platform: 'instagram' }] });
    expect(out.ads.map((a: any) => String(a.id))).toEqual(['900000102', 'operator-1']);
    expect(out.ads[1]).toMatchObject({ source: 'operator', media_asset_ids: ['f1'], format: '9:16' });
    expect(out.count).toBe(2);
    expect(out.excluded_ads.map((a: any) => a.id)).toEqual([900000103]);
    expect(out.operator_links.map((l: any) => l.url)).toEqual(['https://www.instagram.com/reel/X/']);
  });
  it('materiały operatorki działają bez żadnego szukania; przypadkowe marki GetHookd znikają z wyboru', () => {
    expect(withOperatorEdits(null, { competitor_materials: [{ id: 'operator-1', kind: 'file', asset_id: 'f1', media_type: 'image' }] }).ads).toHaveLength(1);
    const partial = { ads: [], brand_query: 'cosy robe', brand_candidates: [{ id: 1, name: 'Cosy Cruises', domains: [] }], missing_requirements: ['Znaleziono 1 pasujących marek — wybierz właściwą.', 'Brak ads.'] };
    expect(withOperatorEdits(partial, {})).toMatchObject({ brand_candidates: [], unmatched_brand_query: 'cosy robe', missing_requirements: ['Brak ads.'] });
    const auto = { ads: [], auto_search: true, brand_query: 'buckwheat pillow', brand_candidates: [{ id: 2, name: 'Sosenki', domains: [] }] };
    expect(withOperatorEdits(auto, {})).toBe(auto);
  });
  it('odrzuconą reklamę można przywrócić także po kolejnym szukaniu, które już jej nie zwróciło', () => {
    const evidence = { excluded_ads: [{ id: '900000103', reason: 'To żelki, nie fajka' }] };
    const latest = { ads: [{ id: 900000102, media_asset_ids: ['a1'] }] };
    const out = withOperatorEdits(latest, evidence);
    expect(out.ads).toEqual(latest.ads);
    expect(out.excluded_ads).toEqual([expect.objectContaining({ id: '900000103', title: 'To żelki, nie fajka' })]);
    expect(withOperatorEdits(null, evidence).excluded_ads).toHaveLength(1);
    expect(withOperatorEdits(latest, { excluded_ads: [] })).toBe(latest);
  });
});

// Podgrzewany szlafrok — dane przykładowe.
const robe = { brand_name: 'https://cosyrobe.example', landing_page: 'https://www.aliexpress.com/item/1005090000000008.html', ad: { manual: true, brand: { id: null, name: 'https://cosyrobe.example', query: 'https://cosyrobe.example' } } };
const storeAd = (n: number) => ({ id: `internet-${n}`, source: 'internet', platform: 'store', media_asset_ids: [`asset${n}`], paid_confirmed: false });
const link = (n: number, extra: any = {}) => ({ url: `https://www.tiktok.com/@cosyrobe.demo83/video/${n}`, platform: 'tiktok', media_asset_ids: [], missing: 'Nie otwarto pełnego filmu; brak zweryfikowanego adresu oryginału.', ...extra });

describe('stan „Reklam” ze wszystkich źródeł (fałszywe „Nie znaleziono reklam”)', () => {
  it('stara sesja GetHookd bez marki i 4 pobrane filmy z internetu: gotowe, a brak dotyczy tylko GetHookd', () => {
    const legacy = { summary: 'Nie znaleziono marki o tej nazwie.', brand_query: 'https://cosyrobe.example', brand_candidates: [], ads: [1, 2, 3, 4].map(storeAd),
      internet: { items: [], summary: 'Znaleziono 100 materiałów. Do aplikacji odebrano 4 plików; pozostałe dostępne jako linki.' },
      missing_requirements: ['Nie znaleziono reklam marki o tej nazwie. Wpisz dokładną nazwę albo adres sklepu.', 'Brak ads.'] };
    const { status, result } = settleAds('partial', legacy);
    expect(status).toBe('completed');
    expect(result).toMatchObject({ missing_requirements: [], gethookd_missing: 'W GetHookd nie ma marki „cosyrobe.example”.', summary: legacy.internet.summary });
    // Idempotentne: panel liczy to jeszcze raz na wyniku z getStages przy sesji „partial”.
    expect(settleAds('partial', result).status).toBe('completed');
    expect(settleAds('partial', result).result).toBe(result);
  });
  it('obecny komunikat GetHookd i odrzucone kandydatki tak samo; prawdziwe braki i brak materiałów zostają', () => {
    const now = { summary: 'W GetHookd nie ma marki „cosy robe”.', brand_query: 'cosy robe', brand_candidates: [], ads: [storeAd(1)], missing_requirements: ['W GetHookd nie ma reklam marki „cosy robe”. Dodaj sklep albo profil marki, wtedy szukanie w internecie znajdzie jej filmy.'] };
    expect(settleAds('completed', now)).toMatchObject({ status: 'completed', result: { missing_requirements: [], gethookd_missing: 'W GetHookd nie ma marki „cosy robe”.' } });
    expect(settleAds('partial', { ads: [storeAd(1)], unmatched_brand_query: 'cosy robe', missing_requirements: [] }).result).toMatchObject({ gethookd_missing: 'W GetHookd nie ma marki „cosy robe”.' });
    expect(settleAds('partial', { ads: [storeAd(1)], unmatched_brand_query: 'cosy robe' }).result.unmatched_brand_query).toBeUndefined();
    const blocked = { ads: [storeAd(1)], missing_requirements: ['Brak ads.', 'Instagram w Chrome maszyny worker-1 wymaga zalogowania — pliki rolek nie zostały pobrane.'] };
    expect(settleAds('partial', blocked)).toMatchObject({ status: 'partial', result: { missing_requirements: [blocked.missing_requirements[1]] } });
    const choose = { ads: [storeAd(1)], brand_candidates: [{ id: 1 }], missing_requirements: ['Znaleziono 2 pasujących marek — wybierz właściwą.'] };
    expect(settleAds('partial', choose).status).toBe('partial');
    const nothing = { ads: [], summary: 'Nie znaleziono marki o tej nazwie.', missing_requirements: ['Nie znaleziono reklam marki o tej nazwie. Wpisz dokładną nazwę albo adres sklepu.', 'Brak ads.'] };
    expect(settleAds('partial', nothing)).toEqual({ status: 'partial', result: nothing });
    expect(settleAds('running', { ads: [storeAd(1)], missing_requirements: ['Brak ads.'] }).status).toBe('running');
  });
});

describe('„Pobierz pliki”: powody braku pliku i kolejne paczki linków', () => {
  it('powód z kodu agenta, a w starych zapisach z opisu; pobrany plik nie ma powodu', () => {
    expect(linkFailure(link(1, { missing_code: 'removed' }))).toBe('removed');
    expect(linkFailure(link(1, { missing_code: 'blocked' }))).toBe('retry');
    expect(linkFailure(link(1))).toBe('retry');
    expect(linkFailure(link(1, { missing: 'Pobieranie zwróciło nieobsługiwany blob; oględziny zasłonił formularz wieku/logowania.' }))).toBe('login');
    expect(linkFailure(link(1, { missing: 'Ten post to karuzela zdjęć.' }))).toBe('not_video');
    expect(linkFailure(link(1, { missing: 'Nie pobrano pliku: Odpowiedź nie jest filmem ani obrazem' }))).toBe('retry');
    expect(linkFailure(link(1, { missing: '' }))).toBeNull();
    expect(linkFailure({ ...link(1), media_asset_ids: ['a'] })).toBeNull();
  });
  it('96 linków: kolejne kliknięcia biorą kolejne dziesiątki, Instagram pierwszy; usunięte nie wracają, nieudane na końcu', () => {
    const links = [...Array.from({ length: 83 }, (_, i) => ({ url: `tt${i}`, platform: 'tiktok', views: i % 7 ? 1000 + i : null })),
      ...Array.from({ length: 13 }, (_, i) => ({ url: `ig${i}`, platform: 'instagram', views: null }))] as any[];
    const first = nextDownloadBatch(links);
    expect(first.urls).toHaveLength(10);
    expect(first.urls.every(url => url.startsWith('ig'))).toBe(true);
    expect(first.retry).toBe(false);
    // Próba zapisana przy linkach: następna paczka to kolejne linki, nie te same.
    const tried = links.map(l => first.urls.includes(l.url) ? { ...l, attempts: 1, failure: l.url === 'ig0' ? 'removed' : 'login' } : l);
    const second = nextDownloadBatch(tried);
    expect(second.urls.filter(url => first.urls.includes(url))).toEqual([]);
    expect(second.urls.slice(0, 3)).toEqual(['ig10', 'ig11', 'ig12']);
    expect(second.urls.slice(3)).toEqual(['tt82', 'tt81', 'tt80', 'tt79', 'tt78', 'tt76', 'tt75']);
    const all = links.map(l => ({ ...l, attempts: 1, failure: l.url === 'ig0' ? 'removed' : l.url === 'ig1' ? 'other_product' : 'login' }));
    const again = nextDownloadBatch(all);
    expect(again.retry).toBe(true);
    expect(again.urls).not.toContain('ig0');
    expect(again.urls).not.toContain('ig1');
    expect(nextDownloadBatch([{ url: 'x', platform: 'store' }, { url: 'y', platform: 'web' }]).urls).toEqual([]);
  });
});

describe('strona sklepu konkurencji osobno od zdjęć produktu', () => {
  it('znany sklep, a etap ma tylko zdjęcia oferty AliExpress: strona niepobrana (nie „Gotowe”)', () => {
    const identity = competitorIdentity(robe);
    const own = { source_mode: 'manual_v1', summary: 'Pobrano dane i zdjęcia oferty AliExpress.', url: 'https://www.aliexpress.com/item/1005090000000008.html', assets: [{ asset_id: 'a', origin: 'aliexpress' }] };
    expect(storePageState(identity, own)).toEqual({ state: 'none', homepage: true, render_error: null });
    const page = { ...own, store_url: 'https://cosyrobe.example/', snapshot_asset_id: 's', assets: [...own.assets, { asset_id: 'b', origin: 'store' }] };
    expect(storePageState(identity, { ...page, render_error: 'Nie przygotowano renderu strony.' })).toMatchObject({ state: 'no_render', homepage: true, render_error: 'Nie przygotowano renderu strony.' });
    expect(storePageState(identity, { ...page, rendered_preview_asset_id: 'r' })).toMatchObject({ state: 'ready', homepage: true });
    const product = competitorIdentity({ ...robe, ad: { ...robe.ad, competitor_identity: { store_url: 'https://cosyrobe.example/products/cosy-robe-heated-robe' } } });
    expect(storePageState(product, { ...page, store_url: 'https://cosyrobe.example/products/cosy-robe-heated-robe', rendered_preview_asset_id: 'r' })).toMatchObject({ state: 'ready', homepage: false });
  });
  it('bez adresu sklepu nie ma strony do pobrania; produkt z GetHookd ma w etapie tylko stronę', () => {
    expect(storePageState(competitorIdentity({ landing_page: robe.landing_page, ad: { manual: true } }), { assets: [] })).toBeNull();
    const gethookd = competitorIdentity({ brand_name: 'Puchatek', landing_page: 'https://puchatek.example/products/x', ad: { competitor: { id: 7, name: 'Puchatek' } } });
    expect(storePageState(gethookd, null)).toMatchObject({ state: 'none' });
    expect(storePageState(gethookd, { rendered_preview_asset_id: 'r', store_url: 'https://puchatek.example/products/x' })).toMatchObject({ state: 'ready', homepage: false });
  });
});
