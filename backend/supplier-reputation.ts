// Dostawca AliExpress z dużą liczbą zamówień i dobrymi opiniami:
// cel — co najmniej 1000 zamówień i ocena 4,8; jeszcze „ujdzie” — 500 zamówień i 4,7. Dane pochodzą z aliexpress_product_details
// (ordersCount, averageRating, reviewCount, store) — gdy AliExpress ich nie podał, nic nie zgadujemy.
// Progi nie są barierą: bierzemy aukcję z najlepszymi danymi, poniżej celu z uwagą,
// a decyzję podejmuje operatorka. Ocena 0 przy braku opinii to „brak opinii” (nowa aukcja), nie zła ocena.

export const REPUTATION_TARGET = { orders: 1000, rating: 4.8 };
export const REPUTATION_MIN = { orders: 500, rating: 4.7 };
/** Ocena liczy się w kolejności od tylu opinii („sensowna liczba opinii”); mniej — ocena pokazana, ale nie przesądza. */
export const RATING_MIN_REVIEWS = 5;
export type ReputationTier = 'target' | 'acceptable' | 'weak' | 'no_reviews' | 'unknown';
export type Reputation = { orders: number | null; rating: number | null; reviews: number | null; store: Record<string, unknown> | null; tier: ReputationTier };

const num = (value: unknown) => { const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN; return Number.isFinite(n) ? n : null; };

export function reputationOf(details: any): Reputation {
  const orders = num(details?.ordersCount), reviews = num(details?.reviewCount);
  // AliExpress podaje 0 jako ocenę aukcji, której nikt jeszcze nie ocenił (19 zamówień, 0 opinii) — to brak oceny.
  const raw = num(details?.averageRating), rating = raw === 0 || reviews === 0 ? null : raw;
  const store = details?.store && typeof details.store === 'object' ? details.store : null;
  const tier: ReputationTier = orders == null || raw == null && reviews == null ? 'unknown' : rating == null ? 'no_reviews'
    : orders >= REPUTATION_TARGET.orders && rating >= REPUTATION_TARGET.rating ? 'target'
    : orders >= REPUTATION_MIN.orders && rating >= REPUTATION_MIN.rating ? 'acceptable' : 'weak';
  return { orders, rating, reviews, store, tier };
}

/** Rząd wielkości zamówień (0–9, 10–99, 100–999, 1000+ …). AliExpress i tak zaokrągla („1000+”, „5000+”). */
export const ordersBand = (r?: Reputation) => r?.orders == null ? -1 : r.orders < 10 ? 0 : Math.floor(Math.log10(r.orders));
/** Ocena brana pod uwagę przy sensownej liczbie opinii (brak liczby opinii przy podanej ocenie — ocena się liczy). */
const ratingKey = (r?: Reputation) => r?.rating == null ? -1 : r.reviews != null && r.reviews < RATING_MIN_REVIEWS ? 0 : r.rating;
/**
 * Kolejność ofert (900 zamówień i 4,5 przed 60 zamówieniami i 5,0): najpierw najwięcej zamówień,
 * potem najlepsza ocena przy sensownej liczbie opinii, potem łączny koszt z wysyłką w złotych z dopłatą za jej termin
 * (shipping_score), bez kursu dostawa w zasadzie sklepu i cena.
 */
type Ranked = { reputation?: Reputation; total_price: number; delivery_confirmed?: boolean; delivery_long?: boolean; shipping_score?: number | null; low_stock?: boolean; other_design?: boolean; market_gaps?: number };
/** Oferta z rażąco drogą wysyłką: koszt z wysyłką i dopłatą za termin o ponad 30 zł i ponad 30% wyższy niż najtańszej z tym
 *  produktem. */
export const SHIPPING_TOO_EXPENSIVE = { pln: 30, share: 0.3 } as const;
function tooExpensiveAmong<T extends Ranked>(offers: T[]) {
  const scores = offers.map(o => o.shipping_score).filter((v): v is number => v != null && Number.isFinite(v));
  const best = scores.length ? Math.min(...scores) : null;
  return (o?: T) => !!o && best != null && o.shipping_score != null && o.shipping_score > best + Math.max(SHIPPING_TOO_EXPENSIVE.pln, SHIPPING_TOO_EXPENSIVE.share * best);
}
export function rankOffers<T extends Ranked>(offers: T[]): T[] {
  const tooExpensive = tooExpensiveAmong(offers);
  // Najpierw stan wybranego wariantu: aukcja z mniej niż LOW_STOCK sztuk przegrywa z tym samym produktem z towarem, ale zostaje, gdy innej nie ma.
  // Potem rozsądny koszt, potem dostawa w 14 dniach: aukcja z potwierdzoną dostawą ponad 14 dni idzie niżej — zostaje, gdy innej
  // z tym produktem nie ma; „90” (brak terminu) nie.
  // Potem nasz wzór (compare_listing: ten sam model w innym wzorze przegrywa — sklep pokazuje nasz) i dostawa do wszystkich krajów
  // produktu: aukcja, która do części krajów nie wysyła, idzie niżej.
  return [...offers].sort((a, b) => Number(a.low_stock === true) - Number(b.low_stock === true)
    || Number(a.other_design === true) - Number(b.other_design === true)
    || (a.market_gaps ?? 0) - (b.market_gaps ?? 0)
    || Number(tooExpensive(a)) - Number(tooExpensive(b))
    || Number(a.delivery_long === true) - Number(b.delivery_long === true)
    || (b.reputation?.orders ?? -1) - (a.reputation?.orders ?? -1)
    || ratingKey(b.reputation) - ratingKey(a.reputation)
    || (a.shipping_score != null && b.shipping_score != null ? a.shipping_score - b.shipping_score : 0)
    || Number(b.delivery_confirmed === true) - Number(a.delivery_confirmed === true)
    || a.total_price - b.total_price);
}

/**
 * Wybór oferty. W tym samym rzędzie wielkości zamówień wygrywa
 * oferta wskazana przez agenta: on widzi magazyn, termin dostawy i wariant. Bez tego ranking brał wysyłkę z Chin bez
 * potwierdzonego terminu, bo miała 6 zamówień zamiast 5, zamiast wskazanej przez agenta oferty z Hiszpanii z dostawą w 2–9 dni.
 */
export function chooseOffer<T extends Ranked & { product_id?: unknown }>(offers: T[], agentProductId?: string | null): T | undefined {
  const ranked = rankOffers(offers);
  const pick = agentProductId ? ranked.find(o => String(o.product_id) === agentProductId) : undefined;
  // Wskazanie agenta nie przeskakuje do rażąco droższej wysyłki.
  const tooExpensive = tooExpensiveAmong(offers);
  // Ani do aukcji z mniejszym stanem (mała liczba sztuk przegrywa zawsze, także ze wskazaniem agenta).
  return pick && !!pick.low_stock === !!ranked[0]?.low_stock && !!pick.other_design === !!ranked[0]?.other_design && (pick.market_gaps ?? 0) === (ranked[0]?.market_gaps ?? 0) && ordersBand(pick.reputation) === ordersBand(ranked[0]?.reputation) && !!pick.delivery_long === !!ranked[0]?.delivery_long && tooExpensive(pick) === tooExpensive(ranked[0]) ? pick : ranked[0];
}

const pl = (n: number) => n.toLocaleString('pl-PL');
export function reputationLabel(r: Reputation) {
  if (r.tier === 'unknown') return null;
  if (r.rating == null) return `${pl(r.orders!)} zamówień, brak opinii`;
  return `${pl(r.orders!)} zamówień, ocena ${r.rating.toLocaleString('pl-PL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}${r.reviews != null ? ` (${pl(r.reviews)} opinii)` : ''}`;
}
/** Uwaga dla operatorki, gdy dane są poniżej celu — informacja do decyzji, nie odrzucenie. */
export function reputationWarning(r: Reputation): string | null {
  if (r.tier === 'target') return null;
  if (r.tier === 'unknown') return 'AliExpress nie podał liczby zamówień i ocen tej oferty — sprawdź je na stronie oferty przed zamówieniem.';
  if (r.tier === 'no_reviews') return `Aukcja bez opinii: ${pl(r.orders!)} zamówień i jeszcze nikt jej nie ocenił (może to nowa oferta). Cel to ${pl(REPUTATION_TARGET.orders)} zamówień i ocena 4,8 — zdecyduj, czy ją bierzemy.`;
  if (r.tier === 'acceptable') return `Dostawca „ujdzie”: ${reputationLabel(r)}. Cel to co najmniej ${pl(REPUTATION_TARGET.orders)} zamówień i ocena 4,8 — takiej oferty nie znaleziono.`;
  return `Poniżej celu: ${reputationLabel(r)} (cel ${pl(REPUTATION_TARGET.orders)} zamówień i ocena 4,8). To najlepsza znaleziona aukcja — zdecyduj, czy ją bierzemy, albo wklej własny link.`;
}

// Pułapka AliExpress: sprzedawcy ustawiają jako pierwszy i najtańszy wariant
// samą część albo dodatek (wkład, filtr, końcówkę), żeby w katalogu pokazać niższą cenę. Klient ma
// dostać cały produkt z reklamy, więc taki wybór sygnalizujemy.
// Nazwa wariantu wprost o części („refill”, „only”, „wkład”) albo sama nazwa części („Filter”, „Fliter”).
// Ogólne „filter” w dłuższej nazwie („Shower head with filter”) nie jest sygnałem — to często cały produkt.
const PART_ONLY = /(\bonly\b|\brefills?\b|\bcartridges?\b|\breplacements?\b|\bspare\b|\baccessor(y|ies)\b|wkład|wklad|zapas|część|części)/i;
const PART_ALONE = /^\s*(\d+\s*(pcs?|x)\s*)?(filters?|fliters?|filtr\p{L}*|cores?)\s*$/iu;
export function partVariantWarning(chosen: { label?: string | null; skuAttr?: string | null; offerSalePrice?: unknown } | null | undefined, variants: { skuId?: unknown; offerSalePrice?: unknown }[], chosenSku: string) {
  if (!chosen) return null;
  const label = String(chosen.label ?? chosen.skuAttr ?? '').trim();
  const price = Number(chosen.offerSalePrice);
  const others = variants.filter(v => String(v.skuId) !== chosenSku).map(v => Number(v.offerSalePrice)).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  const median = others.length ? others[Math.floor(others.length / 2)] : null;
  const cheap = median != null && Number.isFinite(price) && price > 0 && price < median * 0.6;
  const named = PART_ONLY.test(label) || PART_ALONE.test(label);
  if (!cheap && !named) return null;
  const why = [named ? `nazwa „${label}” wskazuje na część` : '', cheap ? `kosztuje ${price.toFixed(2)}, a pozostałe warianty zwykle ok. ${median!.toFixed(2)}` : ''].filter(Boolean).join(' i ');
  return `Wybrany wariant${label ? ` „${label}”` : ''} może być samą częścią albo dodatkiem, a nie całym produktem z reklamy (${why}). Sprawdź w zakładce AliExpress i w razie potrzeby kliknij „Zmień wariant”.`;
}
