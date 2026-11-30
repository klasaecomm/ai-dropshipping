import { useState } from "react";
import { Loader2 } from "lucide-react";
import { ExternalLink, Fold, StatusNote } from "./common";
import { Button } from "./ui/button";
import { thumbUrl } from "../lib/api";
import { aliExpressItemUrl, LOW_STOCK, lowStock, offerState, otherVariantsInStock, variantStocks } from "../../../shared/offer-availability";

// Stan wybranej oferty AliExpress w zakładce AliExpress (panel nie może mówić „Gotowe”, gdy AliExpress odpowiada „item is no longer
// available” albo „can't be shipped to your address”). Na wierzchu jedno zdanie i „Sprawdź ponownie”; skutki, co zrobić i odpowiedź
// AliExpress zwinięte w „Szczegóły”. Przy niedostępnej ofercie inne zapisane oferty z wyszukiwania — do sprawdzenia, bez podmiany.
const when = (iso?: string | null) => iso ? new Date(iso).toLocaleString("pl-PL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
// Jedno zdanie na wierzchu mieści się w wąskim panelu (pełny opis z nazwą wariantu jest pierwszy w „Szczegóły”).
function headline(s: NonNullable<ReturnType<typeof offerState>>) {
  const reason = s.status === "unavailable" ? s.reason : s.blocked ? s.confirmed?.reason : s.reason;
  if (reason === "sku_unavailable") return s.sku?.stock === 0 || s.sku == null ? "Wybrany wariant: 0 sztuk." : "Wariant wyłączony ze sprzedaży.";
  if (reason === "sku_missing") return "Wariantu nie ma już w ofercie.";
  if (reason === "offer_gone") return "Aukcja zniknęła z AliExpress.";
  if (reason === "no_route") return "Brak dostawy do Polski.";
  return reason === "request_failed" ? "Brak odpowiedzi AliExpress." : "Niepełna odpowiedź AliExpress.";
}
const EFFECTS = "Dopóki tak jest: sklep nie przejdzie do sprzedaży ani publikacji, kampania nie wystartuje, kasa sklepu nie przyjmie płatności za ten wariant, a zamówienie nie pójdzie do AliExpress. Zdjęcia, research, marka i kreacje zostają.";

// „Szukaj innej oferty”: „Sprawdź ponownie”
// czyta tylko tę samą ofertę, więc przy prawdziwym braku zawsze pokaże to samo, a szukanie od nowa siedziało w „⋯”. Przy braku towaru
// i przy małym stanie obie akcje stoją obok siebie; szukanie od nowa dostaje powód (backend: search_again).
export function OfferAvailability({ product, busy, onRecheck, onSearchAgain }: { product: any; busy: boolean; onRecheck: () => void | Promise<void>; onSearchAgain?: () => void }) {
  const [checking, setChecking] = useState(false);
  const s = offerState(product);
  const low = lowStock(product);
  if (!s || s.status === "available" && low == null) return null;
  const recheckNow = async () => { setChecking(true); try { await onRecheck(); } finally { setChecking(false); } };
  const searchAgain = onSearchAgain && <button type="button" className="inline-action" disabled={busy} onClick={onSearchAgain}>Szukaj innej oferty</button>;
  // Wynik sprawdzenia często się nie zmienia, więc widać, że trwa, i widać godzinę ostatniego sprawdzenia.
  const recheck = <>
    {searchAgain}
    <button type="button" className="inline-action" disabled={busy} onClick={() => void recheckNow()}>{checking ? <><Loader2 className="animate-spin inline" size={13} aria-hidden /> Sprawdzanie…</> : "Sprawdź ponownie"}</button>
    {s.at && <span className="supplier-checked-at">sprawdzono {when(s.at)}</span>}
  </>;
  const searchHint = onSearchAgain ? "„Szukaj innej oferty” — AI poszuka tego produktu na innych aukcjach, najpierw z towarem; " : "";
  if (s.status === "available" && low != null) return <StatusNote tone="warning" title="Mało sztuk" actions={recheck} details={<>
    <p>Wybrany wariant ma {low} szt. na AliExpress (mniej niż {LOW_STOCK}). Przy kilku zamówieniach może zabraknąć towaru.</p>
    <p>Co zrobić: {searchHint ? `${searchHint}albo w` : "W"}ybierz inny wariant na liście „Warianty”.</p>
  </>}>{`Wybrany wariant: ${low} szt.`}</StatusNote>;
  const tech = s.detail && <p className="supplier-tech">Odpowiedź AliExpress: {s.detail}</p>;
  // Wyprzedany sam główny wariant (np. 3 z 9 wariantów po 0 sztuk): nie „oferta niedostępna”, tylko ile wariantów ma towar i ile sztuk.
  const others = otherVariantsInStock(product);
  if (s.blocked && others > 0) {
    const rows = variantStocks(product), inStock = rows.filter(v => v.available).sort((a, b) => (b.stock ?? 0) - (a.stock ?? 0));
    const total = inStock.reduce((sum, v) => sum + (v.stock ?? 0), 0), low = inStock.filter(v => v.stock != null && v.stock < LOW_STOCK).length;
    return <StatusNote tone="error" className="supplier-variant-note" title="Główny wariant niedostępny" actions={recheck} details={<>
      <p>{(s.status === "unavailable" ? s.problem : s.confirmed?.problem) ?? "Wybranego wariantu nie da się teraz kupić."}</p>
      <p>Pozostałe warianty według AliExpress:</p>
      <ul className="supplier-stock-list">{inStock.map(v => <li key={v.sku_id}>{v.label ?? v.sku_id}: {v.stock == null ? "stan nieznany" : <span className={v.stock < LOW_STOCK ? "text-warning" : undefined}>{v.stock} szt.</span>}</li>)}</ul>
      {low > 0 && <p>Mało sztuk (mniej niż {LOW_STOCK}): {low} z {inStock.length} dostępnych wariantów.</p>}
      <p>Dopóki główny wariant ma 0 sztuk, sklep nie przejdzie do sprzedaży ani publikacji, a kampania nie wystartuje. Zdjęcia, research, marka i kreacje zostają.</p>
      <p>Co zrobić: {searchHint}wybierz inny główny wariant na liście „Warianty” albo inną ofertę, albo kliknij „Sprawdź ponownie”, gdy sprzedawca uzupełni stan.</p>
      {tech}
    </>}>{`Towar ma ${inStock.length} z ${rows.length} wariantów, razem ${total} szt.`}</StatusNote>;
  }
  if (s.blocked) {
    const problem = s.status === "unavailable" ? s.problem : s.confirmed?.problem;
    return <StatusNote tone="error" title="Oferta niedostępna na AliExpress" actions={recheck} details={<>
      <p>{problem ?? "Wybranego wariantu nie da się teraz kupić."} {s.status === "unavailable" ? `Sprawdzono ${when(s.at)}, dostawa do Polski.` : `Niedostępna od sprawdzenia ${when(s.confirmed?.at)}; ostatnia próba ${when(s.at)} nie dostała odpowiedzi.`}</p>
      <p>{EFFECTS}</p>
      <p>Co zrobić: {searchHint}wybierz inną ofertę (niżej „Inne oferty z wyszukiwania” albo pole „Inna oferta”) albo kliknij „Sprawdź ponownie”, gdy sprzedawca uzupełni stan.</p>
      {tech}
    </>}>{headline(s)}</StatusNote>;
  }
  return <StatusNote tone="warning" title="Nie potwierdzono dostępności" actions={recheck} details={<>
    <p>{s.problem ?? "Nie udało się sprawdzić oferty."} Próba: {when(s.at)}. {s.confirmed ? `Ostatnio potwierdzono ${when(s.confirmed.at)}.` : "Brak wcześniejszego potwierdzenia dostępności tego wariantu."}</p>
    <p>Panel sprawdzi ofertę sam za kilka godzin; do tego czasu cena i dostawa mogą być nieaktualne.</p>
    {tech}
  </>}>{`${headline(s).replace(/\.$/, "")} · ${when(s.at)}`}</StatusNote>;
}

/** Inne oferty zapisane przy szukaniu dostawcy (np. dwa inne sklepy z tym samym towarem). Dane z dnia szukania —
 *  „Sprawdź tę ofertę” sprawdza ją jak wklejony link; nic nie podmienia się samo. */
export function OtherSavedOffers({ offers, current, busy, onCheck }: { offers: any[]; current: any; busy: boolean; onCheck: (offer: any) => void }) {
  const others = offers.filter(o => String(o.product_id ?? "") !== String(current?.product_id ?? ""));
  if (!others.length) return null;
  return <Fold className="supplier-proposals" title="Inne oferty z wyszukiwania" count={others.length} hint="dane z dnia szukania">
    <ul className="supplier-proposal-list">{others.map(o => <li key={`${o.product_id}:${o.sku_id}`}>
      {o.candidate_asset_id ? <img className="supplier-offer-image" src={thumbUrl(`/api/assets/${o.candidate_asset_id}`, 160)} alt="Zdjęcie wariantu oferty" loading="lazy" /> : <span className="supplier-offer-image" aria-hidden />}
      <div className="supplier-proposal-body">
        <ExternalLink href={aliExpressItemUrl(o.product_id, o.sku_id) ?? o.url} className="supplier-proposal-title">{o.name ?? o.url}</ExternalLink>
        <span className="side-text">{o.variant ? `Wariant: ${String(o.variant)} · ` : ""}{o.ordersCount != null ? `${Number(o.ordersCount).toLocaleString("pl-PL")} zamówień · ` : ""}{o.averageRating != null ? `ocena ${Number(o.averageRating).toLocaleString("pl-PL")}` : ""}</span>
        <span className="supplier-proposal-actions"><Button size="sm" variant="outline" disabled={busy} onClick={() => onCheck(o)}>Sprawdź tę ofertę</Button></span>
      </div>
    </li>)}</ul>
  </Fold>;
}
