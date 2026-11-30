// Ręczne uzupełnianie konkurenta: każda część osobno, materiały i odrzucone reklamy przy produkcie,
// sklep uruchamia pobranie strony, a filmy z /api/assets idą fragmentami (Range).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { baza, closeDb, initDb } from './db';
import { createManualProduct } from './manual-create';
import { addCompetitorMaterials, removeCompetitorMaterial, saveCompetitorIdentity, saveCompetitorLogo, setAdExcluded } from './competitor-edit';
import { createStage, getProduct, getSession, getStages, storeTarget } from './workflow';
import { listStages } from './product-list';
import { saveAsset, serveAsset } from './assets';

// 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const enabled = !!process.env.TEST_DATABASE_URL;
describe.skipIf(!enabled)('konkurent uzupełniany ręcznie', () => {
  beforeAll(async () => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; process.env.GETHOOKD_AI_TOKEN = 'test'; process.env.ASSET_DIR = await mkdtemp(join(tmpdir(), 'competitor-edit-')); await initDb(); });
  beforeEach(async () => { await baza().query('TRUNCATE app_calls,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE'); });
  afterAll(async () => { await closeDb(); });
  afterEach(() => { vi.unstubAllEnvs(); });
  let n = 0;
  const manual = (name: string, brand_query = '') => createManualProduct({ name, brand_query, aliexpress_url: `https://www.aliexpress.com/item/100500${String(++n).padStart(10, '0')}.html` }, []);
  const evidence = async (id: string) => (await baza().query('SELECT evidence,brand_name FROM ai_product_search_results WHERE id=$1', [id])).rows[0];
  const stores = async (id: string) => (await baza().query("SELECT status FROM app_sessions WHERE product_id=$1 AND stage='store' ORDER BY created_at", [id])).rows;

  it('dodanie produktu: adres sklepu w polu konkurencji jest sklepem (domena do GetHookd), a nie nazwą marki', async () => {
    const { id } = await manual('szlafrok z rękawem dla wróżki z podgrzewaniem', 'https://warmhood.example');
    const row = await evidence(id);
    expect(row.brand_name).toBeNull();
    expect(row.evidence.brand).toEqual({ id: null, name: null, query: 'warmhood.example', store_url: 'https://warmhood.example/' });
    expect(row.evidence.competitor_identity).toEqual({ store_url: 'https://warmhood.example/' });
    expect(storeTarget(await getProduct(id))).toBe('https://warmhood.example/');
    const profile = await manual('Lampka', '@lampkowo_demo');
    const igRow = await evidence(profile.id);
    expect(igRow.evidence.instagram_source).toMatchObject({ handle: 'lampkowo_demo', source: 'operator' });
    expect(igRow.evidence.brand).toMatchObject({ name: null, query: null });
    await expect(manual('Zły link', 'https://www.instagram.com/reel/ABC/')).rejects.toThrow(/link do posta/);
  });

  it('każda część osobno: nazwa, sklep (z pobraniem strony), profil; adres w polu marki odsyła do pola „Sklep”', async () => {
    const { id } = await manual('szlafrok z kapturem i kieszeniami', 'warm hood');
    await expect(saveCompetitorIdentity(id, { name: 'https://warmhood.example' })).rejects.toThrow(/To adres sklepu/);
    // Ta sama marka zapisana ładniej: bez zmiany celu szukania.
    await saveCompetitorIdentity(id, { name: 'Warm Hood' });
    let row = await evidence(id);
    expect(row.evidence.competitor_identity.name).toBe('Warm Hood');
    expect(row.evidence.brand.query).toBe('warm hood');
    // Inna marka: następne szukanie po nowej nazwie.
    await saveCompetitorIdentity(id, { name: 'Cozy Robe' });
    row = await evidence(id);
    expect(row.evidence.brand).toMatchObject({ name: 'Cozy Robe', query: 'Cozy Robe' });
    expect(row.brand_name).toBe('Cozy Robe');
    // Sklep: zapis i pobranie strony tym samym etapem „Sklep”.
    await baza().query("UPDATE app_sessions SET status='completed',finished_at=now() WHERE product_id=$1 AND stage='store'", [id]);
    const before = (await stores(id)).length;
    const saved = await saveCompetitorIdentity(id, { store_url: 'warmhood.example/products/warm-hood-heated-robe' });
    expect(saved.started).toBe('store');
    expect(saved.identity.store).toMatchObject({ domain: 'warmhood.example', source: 'operator', product_page: true });
    expect((await stores(id)).length).toBe(before + 1);
    // Ten sam adres drugi raz nie uruchamia pobrania.
    await baza().query("UPDATE app_sessions SET status='completed',finished_at=now() WHERE product_id=$1 AND stage='store'", [id]);
    expect((await saveCompetitorIdentity(id, { store_url: 'https://warmhood.example/products/warm-hood-heated-robe' })).started).toBeNull();
    await expect(saveCompetitorIdentity(id, { store_url: '@warmhood_demo' })).rejects.toThrow(/To profil/);
    // Profil: konto Instagrama od operatorki potwierdza konto marki; usunięcie je zdejmuje.
    const withProfile = await saveCompetitorIdentity(id, { profile_url: 'https://www.instagram.com/warmhood_demo/' });
    expect(withProfile.identity.profiles).toEqual([{ platform: 'instagram', url: 'https://www.instagram.com/warmhood_demo/', handle: 'warmhood_demo', source: 'operator' }]);
    expect((await evidence(id)).evidence.instagram_source).toMatchObject({ handle: 'warmhood_demo', source: 'operator' });
    await saveCompetitorIdentity(id, { remove_profile_url: 'https://www.instagram.com/warmhood_demo/' });
    expect((await evidence(id)).evidence.instagram_source).toBeUndefined();
  });

  it('materiały: pliki są reklamami do kopii, linki — linkami; odrzucona reklama znika także z listy produktów', async () => {
    const { id } = await manual('Lampka do czytania', 'ReadLamp Co.');
    await expect(addCompetitorMaterials(id, [{ bytes: Buffer.from('GIF89a....'), name: 'anim.gif', type: 'image/gif' }], '')).rejects.toThrow(/nieobsługiwany format/);
    await expect(addCompetitorMaterials(id, [], 'https://www.aliexpress.com/item/1.html')).rejects.toThrow(/dostawca/);
    const added = await addCompetitorMaterials(id, [{ bytes: PNG, name: 'reklama.png', type: 'image/png' }], 'https://www.instagram.com/reel/ABC/');
    expect(added).toEqual({ added: 2, skipped: 0 });
    expect((await addCompetitorMaterials(id, [{ bytes: PNG, name: 'reklama-kopia.png', type: 'image/png' }], '')).skipped).toBe(1);
    // Wynik etapu „Reklamy” z GetHookd z reklamą żelków.
    const session = (await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES(gen_random_uuid(),$1,'ads','p','v','{}','completed',$2,now()) RETURNING id", [id, { summary: 'Pobrano reklamy.', ads: [{ id: 900000102, media_asset_ids: [] }, { id: 900000103, media_asset_ids: [] }] }])).rows[0].id;
    expect(session).toBeTruthy();
    await setAdExcluded(id, '900000103', true);
    const ads = (await getStages(id)).find(s => s.key === 'ads') as any;
    expect(ads.result.ads.map((a: any) => String(a.id))).toEqual(['900000102', expect.stringMatching(/^operator-/)]);
    expect(ads.result.ads[1]).toMatchObject({ source: 'operator', media_type: 'image', format: '1:1' });
    expect(ads.result.operator_links.map((l: any) => l.url)).toEqual(['https://www.instagram.com/reel/ABC/']);
    expect(ads.result.excluded_ads.map((a: any) => a.id)).toEqual([900000103]);
    const product = (await baza().query('SELECT * FROM ai_product_search_results WHERE id=$1', [id])).rows[0];
    const listed = (await listStages([product])).get(id)!.find((s: any) => s.key === 'ads');
    expect(listed.result.ads.map((a: any) => String(a.id))).toEqual(['900000102', expect.stringMatching(/^operator-/)]);
    await setAdExcluded(id, '900000103', false);
    expect(((await getStages(id)).find(s => s.key === 'ads') as any).result.ads).toHaveLength(3);
    const link = (await evidence(id)).evidence.competitor_materials.find((m: any) => m.kind === 'link');
    await removeCompetitorMaterial(id, link.id);
    expect((await evidence(id)).evidence.competitor_materials).toHaveLength(1);
  });

  it('materiały bez żadnego szukania: etap „Reklamy” ma czym kopiować; logo konkurenta nie staje się zdjęciem produktu', async () => {
    const { id } = await manual('Szablony do latte');
    await baza().query('DELETE FROM app_sessions WHERE product_id=$1', [id]);
    await addCompetitorMaterials(id, [{ bytes: PNG, name: 'kadr.png', type: 'image/png' }], '');
    const ads = (await getStages(id)).find(s => s.key === 'ads') as any;
    expect(ads).toMatchObject({ status: 'idle' });
    expect(ads.result.ads).toHaveLength(1);
    const logo = await saveCompetitorLogo(id, { bytes: Buffer.concat([PNG, Buffer.from([0])]), name: 'logo.png', type: 'image/png' });
    expect(logo.identity.brand.logo_asset_id).toBeTruthy();
    const thumb = (await baza().query(`SELECT a.id FROM app_assets a WHERE a.product_id=$1 AND a.mime_type LIKE 'image/%' AND COALESCE(a.metadata->>'purpose','')<>'logo' AND (a.kind='source' OR a.metadata->>'purpose'='product')`, [id])).rows.map(r => r.id);
    expect(thumb).not.toContain(logo.identity.brand.logo_asset_id);
    expect((await saveCompetitorLogo(id, null)).identity.brand.logo_asset_id).toBeNull();
  });

  it('przy zajętym pobieraniu zapisuje nowy sklep, ale nie obiecuje uruchomienia nieistniejącej kolejki', async () => {
    const { id } = await manual('Szlafrok');
    const saved = await saveCompetitorIdentity(id, { store_url: 'https://robe.example.com/products/robe' });
    expect(saved.started).toBeNull();
    expect(saved.identity.store.domain).toBe('robe.example.com');
    expect(saved.notice).toContain('pobieranie nie ruszyło');
    expect(saved.notice).not.toContain('pobierze się po zakończeniu');
  });

  it('limit materiałów uwzględnia duplikaty i równoległe zapisy pod blokadą produktu', async () => {
    const { id } = await manual('Materiały');
    const current = Array.from({ length: 29 }, (_, index) => ({ id: `old-${index}`, kind: 'link', url: `https://www.instagram.com/reel/OLD${index}/` }));
    await baza().query("UPDATE ai_product_search_results SET evidence=jsonb_set(evidence,'{competitor_materials}',$2) WHERE id=$1", [id, JSON.stringify(current)]);
    const results = await Promise.allSettled([
      addCompetitorMaterials(id, [], 'https://www.instagram.com/reel/NEW1/'),
      addCompetitorMaterials(id, [], 'https://www.instagram.com/reel/NEW2/'),
    ]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(r => r.status === 'rejected')).toHaveLength(1);
    const saved = (await evidence(id)).evidence.competitor_materials;
    expect(saved).toHaveLength(30);
    expect(await addCompetitorMaterials(id, [], saved.at(-1).url)).toEqual({ added: 0, skipped: 1 });
  });

  it('„Pobierz pliki” z zapisanych linków: szukanie w internecie z tymi linkami, bez agenta ustalającego markę od nowa', async () => {
    vi.stubEnv('SRODOWISKO_API_KEY', 'test'); vi.stubEnv('SRODOWISKO_URL', 'http://srodowisko.test');
    const { id } = await manual('księżniczka', 'warm hood');
    await baza().query("DELETE FROM app_sessions WHERE product_id=$1 AND stage='ads'", [id]);
    const links = await createStage(id, 'ads', { request_id: randomUUID(), ads_gethookd: false, ads_internet: true, internet_links: 'https://www.instagram.com/reel/ABC/\nhttps://www.tiktok.com/@marka/video/1' });
    const options = (await getSession(links.id)).input.options;
    expect(options.ads_flow).toBeUndefined();
    expect(options.internet_links).toEqual(['https://www.instagram.com/reel/ABC/', 'https://www.tiktok.com/@marka/video/1']);
    await baza().query("UPDATE app_sessions SET status='completed',finished_at=now() WHERE id=$1", [links.id]);
    // Zwykłe „Szukaj reklam” własnego produktu nadal idzie jedną sesją agenta konkurencji.
    const full = await createStage(id, 'ads', { request_id: randomUUID(), ads_gethookd: true, ads_internet: true });
    expect((await getSession(full.id)).input.options).toMatchObject({ ads_flow: 'competitor_v1', agent_plugin: 'competitor' });
  });

  // Ostatnia sesja „Reklam” to stare szukanie GetHookd „partial” („Nie znaleziono marki…”, „Brak ads.”),
  // a wcześniejsze szukanie w internecie ma 4 pliki i linki. Etap i lista mówią prawdę: materiały są, GetHookd nie ma marki.
  it('stary brak marki w GetHookd nie przesłania pobranych materiałów: etap i lista gotowe, notka tylko o GetHookd', async () => {
    const { id } = await manual('szlafrok z rękawem dla wróżki z podgrzewaniem');
    await baza().query(`UPDATE ai_product_search_results SET brand_name='https://warmhood.example',evidence=evidence||'{"brand":{"id":null,"name":"https://warmhood.example","query":"https://warmhood.example"}}'::jsonb WHERE id=$1`, [id]);
    await baza().query("DELETE FROM app_sessions WHERE product_id=$1 AND stage='ads'", [id]);
    const product = await getProduct(id);
    const files = await Promise.all([1, 2, 3, 4].map(n => saveAsset(id, null, { bytes: Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(20, n)]), name: `warmhood-store-${n}.webm`, mimeType: 'video/webm', kind: 'source' })));
    const storeUrl = (n: number) => `https://warmhood.example/cdn/shop/files/pc-reel-${n}.webm`;
    const web = { source_mode: 'download_v1', summary: 'Zapisano 4 materiałów z plikami i 2 linków bez pliku.', warnings: [], sources: [],
      ads: files.map((f, n) => ({ id: `internet-${n}`, source: 'internet', platform: 'store', share_url: storeUrl(n), media_type: 'video', media_asset_ids: [f.id], paid_confirmed: false })),
      internet: { summary: 'Znaleziono 6 materiałów. Do aplikacji odebrano 4 plików; pozostałe dostępne jako linki.', items: [...files.map((f, n) => ({ url: storeUrl(n), platform: 'store', media_asset_ids: [f.id] })),
        { url: 'https://www.instagram.com/reel/DemoReel001/', platform: 'instagram', media_asset_ids: [], missing: 'Odtwarzacz używa blob; narzędzie pobierania nie obsługuje takich adresów.' },
        { url: 'https://www.tiktok.com/@warmhood_demo/video/1', platform: 'tiktok', media_asset_ids: [], missing: 'Nie otwarto pełnego filmu; brak zweryfikowanego adresu oryginału.' }] }, missing_requirements: [] };
    const legacy = { source_mode: 'download_v1', summary: 'Nie znaleziono marki o tej nazwie.', warnings: [], sources: [], ads: [], count: 0, brand_query: 'https://warmhood.example', brand_candidates: [],
      missing_requirements: ['Nie znaleziono reklam marki o tej nazwie. Wpisz dokładną nazwę albo adres sklepu.', 'Brak ads.'] };
    const insert = async (status: string, result: any, minutes: number) => (await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,status,prompt,prompt_version,input,result,message,created_at,updated_at)
      VALUES($1,$2,'ads',$3,'test','test',$4,$5,'x',now()-make_interval(mins=>$6),now()-make_interval(mins=>$6)) RETURNING id`, [randomUUID(), id, status, { product, options: {} }, result, minutes])).rows[0].id;
    const webId = await insert('completed', web, 30);
    await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,status,result,finished_at) VALUES($1,'internet_ads_step','web','{}','complete','{}',now())", [webId]);
    const legacyId = await insert('partial', legacy, 10);
    await baza().query(`UPDATE app_sessions SET auto_recovery='{"klasa":"permanent","komunikat":"Wpisz albo wybierz markę konkurencji w zakładce „Reklamy konkurencji”."}'::jsonb WHERE id=$1`, [legacyId]);
    const ads = (await getStages(id)).find(stage => stage.key === 'ads')!;
    expect(ads).toMatchObject({ status: 'completed', session_id: legacyId, saved_internet_session_id: webId });
    expect(ads.result).toMatchObject({ missing_requirements: [], gethookd_missing: 'W GetHookd nie ma marki „warmhood.example”.', summary: web.internet.summary });
    expect(ads.result.ads).toHaveLength(4);
    expect(ads.result.internet.items.filter((i: any) => !i.media_asset_ids.length)).toHaveLength(2);
    const listed = (await listStages([await getProduct(id)])).get(id)!.find((stage: any) => stage.key === 'ads');
    expect(listed).toMatchObject({ status: 'completed', result: { missing_requirements: [], gethookd_missing: 'W GetHookd nie ma marki „warmhood.example”.' } });
    // Bez żadnego materiału brak zostaje brakiem.
    await baza().query("DELETE FROM app_calls WHERE session_id=$1", [webId]);
    await baza().query("DELETE FROM app_sessions WHERE id=$1", [webId]);
    expect((await getStages(id)).find(stage => stage.key === 'ads')).toMatchObject({ status: 'partial', result: { missing_requirements: legacy.missing_requirements } });
  });

  it('pliki z /api/assets: zakres bajtów 206 dla filmu (Safari, przewijanie), zakres poza plikiem 416', async () => {
    const { id } = await manual('Film');
    const video = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(100, 7)]);
    const asset = await saveAsset(id, null, { bytes: video, name: 'rolka.mp4', mimeType: 'video/mp4', kind: 'source' });
    const part = await serveAsset(String(asset.id), null, 'bytes=4-11');
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 4-11/${video.length}`);
    expect(Buffer.from(await part.arrayBuffer()).toString()).toBe('ftypmp42');
    const whole = await serveAsset(String(asset.id), null, null);
    expect(whole.status).toBe(200);
    expect(whole.headers.get('accept-ranges')).toBe('bytes');
    expect((await serveAsset(String(asset.id), null, `bytes=${video.length + 5}-`)).status).toBe(416);
  });
});
