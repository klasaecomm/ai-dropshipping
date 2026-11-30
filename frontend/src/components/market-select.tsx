import { useEffect, useState } from "react";
import { Star } from "lucide-react";
import { chooseMarkets, countries, loadMarkets, marketFlag, marketIdsOf, marketName, refreshMarketSetting, useMarket } from "../lib/market";
import { askConfirm } from "../lib/confirm";
import { usePolling } from "../lib/poll";
import { FilterMenu, FilterOption, MarketFlag } from "./common";

const MAX_FLAGS = 5;
const flagText = (id: string) => { const { flag, lang } = marketFlag({ id }); return lang ? `${flag} ${lang}` : flag; };

// Kraje nowych prac: kilka krajów naraz (pola wyboru, każdy krok robi się dla wszystkich), pierwszy zaznaczony jest rynkiem głównym (gwiazdka). Nowe reklamy powstają od zera dla każdego
// kraju; sklep i zlecenia niezależne od języka biorą rynek główny, a kampanie startują osobno na każdy kraj produktu (panel
// kampanii). Ten sam przycisk z listą co filtry Produktów.
// Zaznaczenia to szkic — zapis jednym przyciskiem, z potwierdzeniem; istniejące reklamy, sklepy i zamówienia zachowują swój
// rynek, zmiana niczego nie publikuje, nie kupuje i nie uruchamia kampanii.
export function MarketSelect() {
  const { setting, profiles, error } = useMarket();
  const [busy, setBusy] = useState(false);
  // Szkic wyboru (null — jak zapisane); otwarcie listy i zmiana w innej karcie wracają do zapisanego.
  const [draft, setDraft] = useState<string[] | null>(null);
  useEffect(() => { void loadMarkets(); }, []);
  // Zmiana krajów w innej karcie: sprawdzamy co 30 s, tylko gdy ta karta jest widoczna.
  usePolling(refreshMarketSetting, 30000);
  useEffect(() => { setDraft(null); }, [setting?.revision]);
  if (!setting || !profiles.length) return null;
  const saved = marketIdsOf(setting);
  const chosen = draft ?? saved;
  const changed = chosen.join() !== saved.join();
  const toggle = (id: string) => setDraft(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  const makeMain = (id: string) => setDraft([id, ...chosen.filter((x) => x !== id)]);
  const save = async () => {
    if (!chosen.length || !changed || busy) return;
    const names = chosen.map((id, i) => `${flagText(id)} ${marketName(id)}${i === 0 && chosen.length > 1 ? " (główny)" : ""}`).join(", ");
    const ok = await askConfirm(`Zapisać kraje nowych prac: ${names}?\n\n`
      + `Nowe reklamy (kopie konkurencji i Własne) powstaną od zera dla każdego zaznaczonego kraju — koszt × liczba krajów (${countries(chosen.length)}). `
      + `Sklep i zlecenia niezależne od języka (np. propozycje angle'i) biorą rynek główny: ${marketName(chosen[0])}; kampanie startują osobno na każdy kraj produktu.\n\n`
      + "Istniejące reklamy, sklepy i zamówienia zostają bez zmian; nic nie zostanie opublikowane ani kupione. "
      + "Kraj do istniejącego produktu — z uzupełnieniem jego gotowych reklam — dodasz w samym produkcie (flagi przy nazwie).", "Zapisz kraje");
    if (!ok) return;
    setBusy(true);
    try { await chooseMarkets(chosen); setDraft(null); } catch { /* komunikat w error */ } finally { setBusy(false); }
  };
  const main = profiles.find((p) => p.id === saved[0]);
  const title = `Kraje nowych prac: ${saved.map((id, i) => `${marketName(id)}${i === 0 && saved.length > 1 ? " (główny)" : ""}`).join(", ")}`
    + `${main?.capabilities && !main.capabilities.mail ? " — sklep do sprzedaży wymaga szablonów maili w języku rynku głównego" : ""}. Istniejące reklamy, sklepy i zamówienia zachowują swój rynek.`;
  return (
    <div className="market-select">
      <FilterMenu align="end" active={saved.length > 1 || saved[0] !== "pl-PL"} title={title} disabled={busy} onToggle={(open) => { if (open) setDraft(null); }}
        label={<><span className="market-select-flags" aria-hidden>{saved.slice(0, MAX_FLAGS).map((id) => <MarketFlag key={id} market={{ id }} />)}
          {saved.length > MAX_FLAGS && <small className="market-more">+{saved.length - MAX_FLAGS}</small>}</span>
          <span>Kraje</span><span className="sr-only">: {saved.map((id) => marketName(id)).join(", ")}</span></>}>
        {/* Stała kolejność krajów (zaznaczenie nie przestawia listy); rynek główny ma gwiazdkę. */}
        {profiles.map((p) => {
          const on = chosen.includes(p.id), isMain = chosen[0] === p.id;
          const missing = p.capabilities && !p.capabilities.mail ? " · bez maili zamówień" : "";
          return (
            <div key={p.id} className="market-option" data-main={isMain || undefined}>
              <FilterOption option={{ key: p.id, label: `${flagText(p.id)} ${p.pl.kraj}`, hint: `${p.pl.jezyk} · ${p.currency}${isMain && chosen.length > 1 ? " · rynek główny" : ""}${missing}` }}
                on={on} disabled={busy || (on && chosen.length === 1)} onClick={() => toggle(p.id)} />
              <button type="button" className="market-main" aria-pressed={isMain} disabled={!on || busy || chosen.length < 2}
                aria-label={isMain ? `${marketName(p.id)} — rynek główny` : `Ustaw jako rynek główny: ${marketName(p.id)}`}
                title={isMain ? "Rynek główny: sklep i zlecenia niezależne od języka" : "Ustaw jako rynek główny"} onClick={() => makeMain(p.id)}><Star size={14} aria-hidden /></button>
            </div>
          );
        })}
        <div className="market-select-foot">
          <span>{chosen.length > 1 ? `Nowe reklamy powstaną dla każdego z ${chosen.length} krajów (koszt × ${chosen.length}). Gwiazdka — rynek główny.` : "Zaznacz kilka krajów, a nowe reklamy powstaną dla każdego z nich."}</span>
          <div>
            {changed && <button type="button" className="inline-action" disabled={busy} onClick={() => setDraft(null)}>Cofnij</button>}
            <button type="button" className="inline-action market-save" disabled={busy || !changed || !chosen.length} onClick={() => void save()}>Zapisz kraje</button>
          </div>
        </div>
      </FilterMenu>
      {error && <span className="market-select-error" role="alert">{error}</span>}
    </div>
  );
}
