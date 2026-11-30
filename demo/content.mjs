// Demo product: everything here is invented (brands, shops, offers, numbers). Addresses use reserved .example domains.
import {createHash} from 'node:crypto';

/** Fixed identifiers: the seed is idempotent and `--reset` removes exactly these records. */
const id = n => `de300000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const IDS = {
  search: id(1), searchRequest: id(2), product: id(10),
  sessions: {ads: id(21), store: id(22), supplier: id(23), research: id(24), brand: id(25)},
  requests: {ads: id(31), store: id(32), supplier: id(33), research: id(34), brand: id(35)},
};
export const DEMO_TAG = 'demo-moon-lamp';
export const AD_ID = 990000000001;

export const PALETTE = {primary: '#1F2A44', secondary: '#3B4A6B', accent: '#F2C76E', bg: '#F7F3EA', text: '#1A1A1A', light: '#EFE9DC', dark: '#0E1424'};
export const COMPETITOR = {brand: 'Lunadorm', domain: 'lunadorm.example', store: 'https://lunadorm.example/products/moon-lamp'};
export const OFFER = {product_id: '9900000000000001', sku_id: '9900000000000101', url: 'https://aliexpress.example/item/9900000000000001.html', store: 'Moonlight Home Store (demo)'};

/** Files of the demo product: [key, stage, kind, name, metadata, drawing]. Drawings come from demo/images.mjs. */
export const FILES = [
  ['ad-1', 'ads', 'source', 'reklama-990000000011-1.png', {ad_id: '990000000011', demo: true}, img => img.adFrame(720, 1280, '#F6D9A0', 21)],
  ['ad-2', 'ads', 'source', 'reklama-990000000012-1.png', {ad_id: '990000000012', demo: true}, img => img.adFrame(864, 1080, '#BFD7FF', 22)],
  ['ad-3', 'ads', 'source', 'reklama-990000000013-1.png', {ad_id: '990000000013', demo: true}, img => img.adFrame(720, 1280, '#FFB4A2', 23)],
  ['store-1', 'store', 'source', 'moon-lamp-main.png', {demo: true}, img => img.productPhoto('#F4E3B5', 31)],
  ['store-2', 'store', 'source', 'moon-lamp-colours.png', {demo: true}, img => img.productPhoto('#BFD7FF', 32, ['#20263A', '#0B0E16'])],
  ['store-3', 'store', 'source', 'moon-lamp-remote.png', {demo: true}, img => img.remotePhoto()],
  ['store-page', 'store', 'source', 'lunadorm-strona-produktu.png', {demo: true, purpose: 'store_render_preview'}, img => img.storePage(34)],
  ['ali-1', 'supplier', 'source', 'aliexpress-9900000000000001-1.png', {demo: true, purpose: 'product'}, img => img.productPhoto('#F6E7C1', 41, ['#2A2F3F', '#12151F'])],
  ['ali-2', 'supplier', 'source', 'aliexpress-9900000000000001-2.png', {demo: true, purpose: 'product'}, img => img.productPhoto('#FFB4A2', 42, ['#2A2F3F', '#12151F'])],
  ['ali-3', 'supplier', 'source', 'aliexpress-9900000000000001-3.png', {demo: true, purpose: 'product'}, img => img.remotePhoto(['#DDE3EA', '#BFC8D3'])],
  ['logo', 'brand', 'generated', 'senka-logo.png', {demo: true, purpose: 'logo'}, img => img.logoMark(PALETTE.primary, PALETTE.accent, PALETTE.bg)],
  ['logo-alt', 'brand', 'generated', 'senka-logo-wariant.png', {demo: true, purpose: 'logo'}, img => img.logoMark(PALETTE.accent, PALETTE.primary, '#FFFFFF')],
];
export const FILE_IDS = Object.fromEntries(FILES.map(([key], i) => [key, id(100 + i)]));
export const DOCUMENT_IDS = {raport_asset_id: id(200), awatar_asset_id: id(201)};

/** Product anatomy card (research tab, "Budowa produktu"); texts in English as the panel feeds them to image models.
 *  Its version must not be lower than ANATOMY_VERSION in backend/product-anatomy.ts, or the panel rebuilds it with AI. */
export const ANATOMY_CARD_VERSION = 3;
export const ANATOMY = {
  product: 'Moon-shaped night lamp, 15 cm sphere with a textured surface, resting on a small wooden stand, with a 16-colour remote.',
  parts: [
    {name: 'sphere', location: 'textured moon surface, light comes through the whole shell', evidence: [1, 2]},
    {name: 'wooden stand', location: 'rectangular base with a short peg the sphere sits on', evidence: [1]},
    {name: 'USB-C port', location: 'underside of the sphere, next to the touch switch', evidence: []},
    {name: 'remote', location: 'separate handheld remote with 12 colour buttons and a timer button', evidence: [3]},
  ],
  connections: [{item: 'USB-C cable', from: 'port on the underside of the sphere, only while charging', to: 'wall adapter (not included)', evidence: []}],
  in_use: 'The sphere stands on the wooden stand on a bedside table; no cable is attached during use, it runs from the built-in battery.',
  storage: '',
  kit: [{item: 'moon lamp', count: 1}, {item: 'wooden stand', count: 1}, {item: 'remote', count: 1}, {item: 'USB-C cable', count: 1}],
  never: ['a cable hanging from the sphere during normal use', 'a flat printed moon instead of a textured surface', 'a metal or plastic stand'],
  uncertain: ['exact position of the touch switch'],
};

export const DOCUMENTS = {
  raport_asset_id: ['research-raport.md', `# Raport z researchu: lampka nocna Księżyc

> Dane pokazowe. Raport jest zmyślony i pokazuje, jak wygląda dokument z etapu Research.

## Rynek
Lampki w kształcie księżyca sprzedają się jako prezent i jako lampka do pokoju dziecka. Reklamy konkurencji pokazują
ciemną sypialnię, ciepłe światło i pilota z kolorami. Najdłużej emitowane reklamy marki Lunadorm (64 dni) mówią o spokojnym
zasypianiu, nie o samej lampie.

## Klient
Rodzic dziecka w wieku 3–8 lat, które boi się ciemności. Drugi segment: osoby kupujące prezent na urodziny lub parapetówkę.

## Wnioski dla marki
- Obietnica: spokojny wieczór i łagodne zasypianie, a nie gadżet.
- Dowód: ściemnianie, wyłącznik czasowy 30 minut, ładowanie USB-C, 16 kolorów.
- Ryzyko: tanie wersje z płaskim nadrukiem zamiast faktury powierzchni — zdjęcia muszą pokazywać fakturę.
`],
  awatar_asset_id: ['karta-awatara.md', `# Karta awatara

> Dane pokazowe.

**Anna, 34 lata**, dwoje dzieci, mieszkanie w bloku. Wieczorem chce, żeby młodsze dziecko zasnęło bez zapalonego światła na korytarzu.

- Boli ją: codzienne „mamo, zostaw światło”, budzenie się w nocy.
- Chce: lampki, którą dziecko samo wyłączy pilotem, i światła, które nie razi.
- Obawy: czy lampka się nie nagrzewa, czy bateria wytrzyma noc, czy to nie plastikowa zabawka.
`],
};

export const KEY_FACTS = {
  audience: 'Rodzice dzieci w wieku 3–8 lat, które boją się ciemności; drugi segment to kupujący prezent.',
  pains: ['Dziecko nie chce zasnąć bez zapalonego światła', 'Zwykła lampka razi i budzi', 'Kable przy łóżku dziecka'],
  desires: ['Spokojne zasypianie bez negocjacji', 'Ciepłe, ściemniane światło', 'Lampka, która wygląda ładnie w pokoju'],
  objections: ['Czy nie nagrzewa się', 'Czy bateria wytrzyma całą noc', 'Czy to nie tania zabawka'],
  beliefs: ['Światło nocne pomaga dziecku poczuć się bezpiecznie', 'Wyłącznik czasowy oszczędza baterię'],
  big_idea: 'Księżyc, który usypia razem z dzieckiem: gaśnie sam po 30 minutach.',
  ump: 'Jasne, białe światło pobudza zamiast uspokajać, a dziecko nie potrafi go samo wyłączyć.',
  ums: 'Ciepłe światło ściemniane pilotem i wyłącznik czasowy 30 minut.',
};

const details = {
  title: 'Lampka nocna Księżyc 3D, 15 cm, 16 kolorów, pilot, USB-C',
  properties: [{name: 'Średnica', value: '15 cm'}, {name: 'Zasilanie', value: 'Akumulator 1200 mAh, USB-C'}, {name: 'Tryby', value: '16 kolorów, ściemnianie, wyłącznik czasowy'}, {name: 'Podstawka', value: 'Drewno'}],
  descriptionHtml: '<p>Lampka w kształcie księżyca z fakturą powierzchni. Pilot z 16 kolorami, ściemnianiem i wyłącznikiem czasowym. Ładowanie przez USB-C.</p>',
  store: {storeName: OFFER.store},
};
const shipping = [
  {serviceName: 'AliExpress Standard Shipping', freightAmount: '0', freightCurrency: 'PLN', estimatedDeliveryTime: '9-14'},
  {serviceName: 'AliExpress Premium Shipping', freightAmount: '14.90', freightCurrency: 'PLN', estimatedDeliveryTime: '6-9'},
];
const variant = {sku_id: OFFER.sku_id, skuId: OFFER.sku_id, label: '15 cm, 16 kolorów', offerSalePrice: '42.90', currency: 'PLN', saleable: true, stock: 812};

/** Same algorithm as backend/research-source.ts researchProductKey (checked by demo/seed.test.ts). */
export function productKey(selected) {
  const canonical = v => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v;
  const d = selected?.details ?? {};
  return createHash('sha256').update(JSON.stringify(canonical({product_id: String(selected?.product_id ?? ''), sku_id: String(selected?.sku_id ?? ''),
    variant: selected?.variant?.label ?? '', title: d.title ?? '', properties: d.properties ?? [], description: d.descriptionHtml ?? ''}))).digest('hex');
}

/** Stage results. `assets` maps a file key to its public asset record (id, url, name, mime_type…). */
export function results(assets, checkedAt) {
  const file = key => assets[key];
  const reputation = {orders: 4870, rating: 4.8, reviews: 1312, tier: 'good', store: {storeName: OFFER.store, positiveRate: 97.1}};
  const selected = {
    ready: true, product_id: OFFER.product_id, sku_id: OFFER.sku_id, url: OFFER.url, details,
    variant, checked_at: checkedAt, mode: 'exact', operator_confirmed: false,
    price: '42.90', currency: 'PLN', shipping_cost: '0', shipping_service: shipping[0].serviceName, shipping_currency: 'PLN', total_unknown: false,
    shipping_options: shipping, shipping_all: shipping, shipping_choice: null,
    assets: ['ali-1', 'ali-2', 'ali-3'].map(file), selected_image_asset_id: file('ali-1').id, image_count: 3, video_count: 0,
    available_media_count: 3, missing_assets: [], unavailable_assets: [],
    original_is_different_product: false, source_role: 'matching_reference',
    market_routes: [{country: 'PL', state: 'ok'}], listing_match: null, reputation, part_warning: null, red_flags: [], red_flags_accepted: null,
    variants: [{skuId: OFFER.sku_id, label: variant.label, offerSalePrice: '42.90', currency: 'PLN', imageUrl: null, saleable: true, stock: 812},
      {skuId: '9900000000000102', label: '18 cm, 16 kolorów', offerSalePrice: '54.90', currency: 'PLN', imageUrl: null, saleable: true, stock: 240}],
  };
  const supplierOffer = {url: OFFER.url, product_id: OFFER.product_id, sku_id: OFFER.sku_id, name: OFFER.store, exact_match: true, same_use_case: true, verified: true,
    currency: 'PLN', reputation, source_evidence: {variant, shipping_options: shipping}, variant: variant.label,
    note: 'Ten sam model co u konkurencji: faktura powierzchni, drewniana podstawka, pilot z 16 kolorami.'};
  const ads = [
    {id: '990000000011', source: 'gethookd', title: 'Zasypia razem z dzieckiem', days_active: 64, format: '9:16', brand_name: COMPETITOR.brand,
      share_url: 'https://ads.example/lunadorm/990000000011', media_asset_ids: [file('ad-1').id], visual_analysis: 'images_and_sampled_frames', metrics: {views: 412000}},
    {id: '990000000012', source: 'gethookd', title: 'Prezent, który świeci każdego wieczoru', days_active: 41, format: '4:5', brand_name: COMPETITOR.brand,
      share_url: 'https://ads.example/lunadorm/990000000012', media_asset_ids: [file('ad-2').id], visual_analysis: 'images_and_sampled_frames', metrics: {views: 158000}},
    {id: '990000000013', source: 'gethookd', title: 'Ciepłe światło zamiast lampy sufitowej', days_active: 33, format: '9:16', brand_name: COMPETITOR.brand,
      share_url: 'https://ads.example/lunadorm/990000000013', media_asset_ids: [file('ad-3').id], visual_analysis: 'images_and_sampled_frames', metrics: {views: 96000}},
  ];
  return {
    selected,
    ads: {summary: 'Trzy najdłużej emitowane reklamy marki Lunadorm (dane pokazowe). Wszystkie pokazują lampkę w ciemnej sypialni.', warnings: [], sources: [],
      source_mode: 'download_v1', brand_query: COMPETITOR.brand, ads, missing_requirements: []},
    store: {summary: 'Strona produktu Lunadorm: zdjęcia lampki, kolory i pilot (dane pokazowe).', warnings: [], sources: [{title: 'Lunadorm — lampka Księżyc', url: COMPETITOR.store}],
      store_url: COMPETITOR.store, domain: COMPETITOR.domain, rendered_preview_asset_id: file('store-page').id, assets: ['store-1', 'store-2', 'store-3'].map(key => ({asset_id: file(key).id, origin: 'store'})),
      price: {amount: 149, currency: 'PLN'}, missing_requirements: []},
    supplier: {summary: 'Ten sam model na AliExpress: 42,90 zł, darmowa dostawa do Polski w 9–14 dni (dane pokazowe).', warnings: [], sources: [{title: 'Oferta AliExpress', url: OFFER.url}],
      suppliers: [supplierOffer], recommended_supplier_url: OFFER.url, selected_product: selected, proposals: [], missing_requirements: []},
    research: (key, assetIds) => ({summary: 'Research rynku i klienta dla lampki Księżyc (dane pokazowe).', warnings: [], sources: [{title: 'Lunadorm — strona produktu', url: COMPETITOR.store}],
      research_version: 2, key_facts: KEY_FACTS, documents: assetIds,
      product_basis: {policy: 'aliexpress_v2', key, product_id: OFFER.product_id, sku_id: OFFER.sku_id},
      supplier_materials: {policy: 'ali-description-images-v1', complete: true, images: []}, missing_requirements: []}),
    brand: {summary: 'Marka Senka: spokojne wieczory i łagodne zasypianie (dane pokazowe).', warnings: [], sources: [],
      brand_flow: 'research_v2', name: 'Senka', slogan: 'Księżyc, który usypia', tagline: 'Księżyc, który usypia',
      positioning: 'Lampka nocna dla rodziców, którzy chcą spokojnych wieczorów bez zapalonego światła na korytarzu.', tone: 'ciepły, spokojny, konkretny',
      palette: PALETTE, palette_name: 'Granat i księżycowe złoto',
      colors: Object.entries(PALETTE).map(([role, hex]) => ({role, hex})),
      typography: {headings: {family: 'Fraunces', weight: 600}, body: {family: 'Karla', weight: 400}},
      research_basis: ['dziecko boi się ciemności → obietnica spokojnego zasypiania', 'wyłącznik czasowy → lampka gaśnie sama'],
      directions: [
        {name: 'Senka', slogan: 'Księżyc, który usypia', positioning: 'Spokojne zasypianie dziecka.', palette: PALETTE},
        {name: 'Lunka', slogan: 'Mały księżyc w każdym pokoju', positioning: 'Ozdoba i prezent.', palette: {...PALETTE, primary: '#2E4A3F'}},
        {name: 'Dobranocka', slogan: 'Światło na dobranoc', positioning: 'Praktyczna lampka nocna.', palette: {...PALETTE, primary: '#4A2E3F'}},
      ],
      chosen_direction: 0, chosen_reason: 'Najlepiej odpowiada na główny ból z researchu: zasypianie bez zapalonego światła.',
      logo_asset_id: file('logo').id, logo_mark_asset_id: file('logo').id, logo_style: 'geometryczny',
      logo_candidates: [{asset_id: file('logo').id, style: 'geometryczny', publication_ready: true}, {asset_id: file('logo-alt').id, style: 'geometryczny, odwrócone kolory', publication_ready: true}],
      logo_choice_reason: 'Prosty sierp czytelny także jako ikona sklepu.',
      approval: {status: 'approved'}, missing_requirements: []},
  };
}
