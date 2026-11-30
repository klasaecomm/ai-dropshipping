import { thumbUrl } from "../lib/api";
import type { Media } from "./competitor";

// Wybór reklam konkurencji do skopiowania: operator sam wybiera filmy i zdjęcia, nie wszystkie naraz.
// Zaznaczone idą do „Skopiuj wybrane” (createStage z copy_ad_ids); niczego nie zaznaczamy za operatora.
// Reklama, która ma już kopię w galerii, ma dopisek „ma kopię”.

const reklam = (n: number) => n === 1 ? "reklama" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "reklamy" : "reklam";
export const pickedText = (n: number) => `${n} ${reklam(n)}`;

export function CopyPick({ ads, picked, copied, disabled, onChange }: {
  /** Reklamy konkurencji do kopii (adVisuals) — każda raz, z identyfikatorem reklamy w key. */ ads: Media[];
  picked: string[];
  /** Reklamy, które mają już kopię w galerii (source_ad_id). */ copied: Set<string>;
  disabled?: boolean;
  onChange: (next: string[]) => void;
}) {
  const ids = ads.map(ad => ad.adId ?? ad.key);
  const toggle = (id: string) => onChange(picked.includes(id) ? picked.filter(x => x !== id) : [...picked, id]);
  const all = ids.length > 0 && ids.every(id => picked.includes(id));
  return <fieldset className="copy-pick" aria-label="Reklamy konkurencji do skopiowania" disabled={disabled}>
    <legend>Wybierz reklamy do skopiowania</legend>
    <div className="copy-pick-head">
      <small>{picked.length ? `Zaznaczone: ${pickedText(picked.length)}` : "Zaznacz reklamy, które kopiujemy (zdjęcia i filmy)."}</small>
      <button type="button" className="inline-action" onClick={() => onChange(all ? [] : ids)}>{all ? "Odznacz wszystkie" : "Zaznacz wszystkie"}</button>
    </div>
    <div className="copy-pick-grid">{ads.map((ad, index) => {
      const id = ids[index], on = picked.includes(id);
      return <label key={id} className="copy-pick-item" data-on={on || undefined}>
        <input type="checkbox" checked={on} onChange={() => toggle(id)} aria-label={`Skopiuj reklamę ${id}`} />
        {!ad.url ? <span className="copy-pick-frame copy-pick-none">Brak pliku</span>
          : ad.video ? <video className="copy-pick-frame" src={ad.url} preload="metadata" muted playsInline />
          : <img className="copy-pick-frame" src={thumbUrl(ad.url, 320)} alt={`Reklama konkurencji ${index + 1}`} loading="lazy" />}
        <span className="copy-pick-meta">{ad.video ? "Film" : "Zdjęcie"}{ad.source ? ` · ${ad.source}` : ""}{copied.has(id) ? " · ma kopię" : ""}</span>
      </label>;
    })}</div>
  </fieldset>;
}
