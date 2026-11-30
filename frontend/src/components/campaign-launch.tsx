import { useEffect, useRef, useState } from "react";
import { Check, Heart, ImageOff, Rocket } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { FilterMenu, FilterOption, MarketFlag, StatusNote } from "./common";
import { api, errorText, thumbUrl } from "../lib/api";
import { countries, marketFlag } from "../lib/market";
import { LAUNCH_RUNNING, LAUNCH_STATE, incomplete, launchLabel, type Launch, type LaunchCreative, type LaunchGroup, type LaunchMarket, type LaunchOptions } from "../lib/commerce";

// Krok „Kampania” panelu kampanii produktu (campaign-panel.tsx). Operator wybiera kreacje i potwierdza start, resztę robi
// serwer: podpina sklep do konta Meta i buduje kampanię sprzedażową (kraj rynku, zakup na pikselu, link sklepu z UTM).
// Osobny zestaw na wideo i na zdjęcia, każdy z własnym budżetem dziennym (domyślnie 50).
// Reklamy idą tylko ze Strony marki produktu — bez gotowej Strony start jest zablokowany.
// „Uruchom od razu po utworzeniu” jest domyślnie odznaczone — kampania powstaje wstrzymana i rusza dopiero po „Wznów”
// w monitoringu. Start dokańcza serwer. Jedno kliknięcie tworzy osobną kampanię na każdy
// zaznaczony kraj produktu (POST /api/meta/launch-group) — domyślnie wszystkie gotowe kraje (w Belgii i Szwajcarii jeden język),
// każdy z kreacjami swojego rynku (ulubione, a bez nich wszystkie gotowe, do 10) i tym samym budżetem, który można zmienić per kraj.
const DEFAULT_BUDGET = "50";
export const MEDIA = [["video", "wideo"], ["image", "zdjęcia"]] as const;
type Media = (typeof MEDIA)[number][0];
type Budget = Record<Media, string>;
export const toMinor = (text: string) => Math.round(Number(text.replace(/\s/g, "").replace(",", ".")) * 100);
export const budgetValid = (minor: number) => Number.isSafeInteger(minor) && minor >= 370 && minor <= 2_000_000;
// Budżet dzienny w walucie konta reklamowego (niezależnie od waluty klientów rynku).
const zl = (minor: number, currency = "PLN") => new Intl.NumberFormat("pl-PL", { style: "currency", currency, minimumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100);
const flagText = (id: string) => { const { flag, lang } = marketFlag({ id }); return lang ? `${flag} ${lang}` : flag; };
const host = (url: string | null | undefined) => { try { return new URL(url ?? "").host.replace(/^www\./, "") + new URL(url ?? "").pathname.replace(/\/$/, ""); } catch { return url ?? ""; } };
const photos = (n: number) => `${n} ${n === 1 ? "zdjęcie" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "zdjęcia" : "zdjęć"}`;
/** „utwórz wstrzymaną” / „utwórz 2 wstrzymane” / „utwórz 5 wstrzymanych”. */
const paused = (n: number) => n === 1 ? "utwórz wstrzymaną" : `utwórz ${n} ${n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "wstrzymane" : "wstrzymanych"}`;

/** Kraje produktu z pola markets; serwer sprzed pakietu krajów daje jeden rynek w store/creatives/market. */
export function marketsOf(o: LaunchOptions): LaunchMarket[] {
  if (o.markets?.length) return o.markets;
  const m = o.market ?? { id: "pl-PL", label: "Polska · polski", countries: ["PL"], currency: "PLN" };
  const blockers = [!o.store?.ready ? "Najpierw opublikuj sklep produktu." : !o.store.ownDomain ? "Sklep nie działa na własnej domenie." : null, o.creatives.length ? null : "Brak gotowych kreacji."].filter(Boolean) as string[];
  const [name, language = ""] = m.label.split(" · ");
  return [{ id: m.id, name, tag: m.countries.join("+"), country: m.countries[0] ?? "PL", language, countries: m.countries, currency: m.currency, store: o.store, creatives: o.creatives, conflict: null, blockers, ready: !blockers.length }];
}
/** Domyślnie wszystkie gotowe kraje, w kraju z kilkoma językami pierwszy gotowy (jeden język na kraj). */
const defaultMarkets = (markets: LaunchMarket[]) => { const seen = new Set<string>(); return markets.filter((m) => m.ready && !seen.has(m.country) && !!seen.add(m.country)).map((m) => m.id); };
/** Kreacje kraju na start: ulubione (serduszko), a bez nich wszystkie gotowe — do 10. */
const defaultCreatives = (m: LaunchMarket) => { const fav = m.creatives.filter((c) => c.favorite); return (fav.length ? fav : m.creatives).slice(0, 10).map((c) => c.assetId); };
const mediaOf = (m: LaunchMarket, ids: string[]) => MEDIA.filter(([k]) => m.creatives.some((c) => c.media === k && ids.includes(c.assetId))).map(([k]) => k);

/** Wybór krajów, budżet każdego kraju (wspólny, z możliwością zmiany per kraj), kreacje kraju, „Uruchom od razu po utworzeniu”
 *  i dwustopniowe potwierdzenie z sumą budżetów. `blocked` = powody z wcześniejszych kroków (Strona marki, konto): formularz widać, przycisk czeka. */
export function CampaignCreate({ productId, options, blocked, initial = null, onLaunched, onChanged, onMonitor }: { productId: string; options: LaunchOptions; blocked: string[];
  /** Start w toku z wcześniejszego wejścia — ekran pokazuje jego postęp zamiast formularza (bez drugiego zlecenia). */ initial?: LaunchGroup | null;
  onLaunched: () => void; onChanged: () => void; onMonitor: () => void }) {
  const markets = marketsOf(options), many = markets.length > 1;
  const [chosen, setChosen] = useState<string[]>(() => defaultMarkets(markets));
  const [picked, setPicked] = useState<Record<string, string[]>>(() => Object.fromEntries(markets.map((m) => [m.id, defaultCreatives(m)])));
  const [common, setCommon] = useState<Budget>({ video: DEFAULT_BUDGET, image: DEFAULT_BUDGET }), [own, setOwn] = useState<Record<string, Budget>>({});
  const [grid, setGrid] = useState<string | null>(many ? null : markets[0]?.id ?? null), [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false), [group, setGroup] = useState<LaunchGroup | null>(initial), [activate, setActivate] = useState(false), [error, setError] = useState("");
  const intent = useRef<{ key: string; id: string } | null>(null);
  // Odświeżenie danych panelu z tym samym zestawem krajów i kreacji nie kasuje wyboru.
  const ids = markets.map((m) => `${m.id}:${m.ready ? 1 : 0}:${m.creatives.map((c) => `${c.assetId}${c.favorite ? "*" : ""}`).join(".")}`).join();
  useEffect(() => { setChosen(defaultMarkets(markets)); setPicked(Object.fromEntries(markets.map((m) => [m.id, defaultCreatives(m)]))); setConfirm(false); }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  // Postęp zleceń w Meta, co 4 s, dopóki ekran jest otwarty; po zamknięciu start dokańcza worker serwera.
  const running = !!group?.markets.some((m) => m.launch && LAUNCH_RUNNING.has(m.launch.status));
  useEffect(() => {
    if (!group || !running) return;
    const t = setTimeout(() => {
      const next = group.id ? api<{ group: LaunchGroup }>(`/api/meta/launch-group?id=${group.id}`).then((d) => d.group)
        // Start sprzed pakietów (bez grupy): postęp każdego zlecenia osobno.
        : Promise.all(group.markets.map(async (m) => m.launch && LAUNCH_RUNNING.has(m.launch.status) ? { ...m, launch: (await api<{ launch: Launch }>(`/api/meta/launch/status?id=${m.launch.id}`)).launch } : m)).then((list) => ({ ...group, markets: list }));
      next.then((g) => { setGroup(g); if (!g.markets.some((m) => m.launch && LAUNCH_RUNNING.has(m.launch.status))) onChanged(); }).catch(() => setGroup({ ...group }));
    }, 4000);
    return () => clearTimeout(t);
  }, [group, running, onChanged]);
  const live = chosen.map((id) => markets.find((m) => m.id === id)!).filter(Boolean);
  const budgetOf = (id: string) => own[id] ?? common;
  // Zestaw powstaje tylko dla typu, który ma zaznaczone kreacje w danym kraju; budżet każdego zestawu osobno.
  const plan = live.map((m) => { const kinds = mediaOf(m, picked[m.id] ?? []), b = budgetOf(m.id);
    return { m, kinds, budgets: Object.fromEntries(kinds.map((k) => [k, toMinor(b[k])])) as Partial<Record<Media, number>> }; });
  const total = plan.reduce((n, p) => n + p.kinds.reduce((x, k) => x + (p.budgets[k] ?? 0), 0), 0);
  const budgetsOk = plan.every((p) => p.kinds.every((k) => budgetValid(p.budgets[k]!)));
  const empty = plan.filter((p) => !p.kinds.length).map((p) => p.m.name);
  const currency = options.account?.currency ?? "PLN", ready = !blocked.length && live.length > 0 && !empty.length && budgetsOk;
  const shownKinds = MEDIA.filter(([k]) => plan.some((p) => p.kinds.includes(k))).map(([k]) => k);
  const reset = () => setConfirm(false);
  const toggleMarket = (id: string) => { reset(); setChosen((c) => c.includes(id) ? c.filter((x) => x !== id) : [...c, id].sort((a, b) => markets.findIndex((m) => m.id === a) - markets.findIndex((m) => m.id === b))); };
  const toggleCreative = (market: string, id: string) => { reset(); setPicked((p) => { const s = p[market] ?? []; return { ...p, [market]: s.includes(id) ? s.filter((x) => x !== id) : s.length >= 10 ? s : [...s, id] }; }); };
  const send = async (list: typeof plan, salt = "") => {
    setBusy(true); setError("");
    const body = { productId, activate, markets: list.map((p) => ({ marketId: p.m.id, assetIds: picked[p.m.id], budgets: p.budgets })) }, key = salt + JSON.stringify(body);
    // Ten sam wybór = ten sam requestId (ponowione kliknięcie nie tworzy drugich kampanii); kraj, który nie ruszył, próbuje jeszcze raz.
    // Ponowienie krajów bez kampanii to nowy pakiet, ale jedno na pakiet, z którego pochodzi (salt) — dwa kliknięcia = ten sam requestId.
    if (intent.current?.key !== key) intent.current = { key, id: crypto.randomUUID() };
    try { const d = await api<{ group: LaunchGroup }>("/api/meta/launch-group", { ...body, requestId: intent.current.id }); setGroup(d.group); setConfirm(false); onLaunched(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const start = () => { if (!confirm) { setConfirm(true); return; } void send(plan); };
  // Ponowienie tylko krajów bez kampanii (nie ruszyły albo Meta odrzuciła) — nowy pakiet, kraje z kampanią nie dostają drugiej.
  const failed = group ? group.markets.filter((m) => !m.launch || ((m.launch.status === "rejected" || m.launch.status === "failed") && !m.launch.metaCampaignId)).map((m) => m.marketId) : [];
  const retry = plan.filter((p) => failed.includes(p.m.id) && p.kinds.length);
  const notReady = markets.filter((m) => !m.ready);
  const label = (n: number) => `${activate ? "Uruchom" : "Utwórz"} ${n > 1 ? `kampanie · ${countries(n)}` : "kampanię"}`;
  return <div className="cp-create">
    <div className="cp-create-form">
      <p className="side-text">Sprzedaż · osobna kampania na każdy kraj: sklep w jego języku, jego reklamy i kierowanie na ten kraj · zakup na pikselu{options.adPage ? ` · reklamy ze Strony „${options.adPage.name}”` : ""}</p>
      {many && <div className="cp-create-bar">
        <FilterMenu label={<><span className="market-select-flags" aria-hidden>{chosen.map((id) => <MarketFlag key={id} market={{ id }} />)}</span><span>Kraje kampanii · {chosen.length}</span></>} active={chosen.length > 0} disabled={busy || !!group}>
          {markets.map((m) => {
            const other = live.find((x) => x.country === m.country && x.id !== m.id);
            return <FilterOption key={m.id} on={chosen.includes(m.id)} disabled={!m.ready || (!!other && !chosen.includes(m.id))} onClick={() => toggleMarket(m.id)}
              option={{ key: m.id, label: `${flagText(m.id)} ${m.name}`, hint: !m.ready ? m.blockers[0] : other && !chosen.includes(m.id) ? `jeden język na kraj — najpierw odznacz: ${other.name}` : `${m.creatives.length} gotowych kreacji · kierowanie ${m.countries.join(", ")}` }} />;
          })}
        </FilterMenu>
        {notReady.length > 0 && <span className="side-text">Bez kampanii: {notReady.map((m) => m.name).join(", ")} — powody w tabeli Kraje.</span>}
      </div>}
      <div className="cp-budgets">{(shownKinds.length ? shownKinds : MEDIA.map(([k]) => k)).map((k) => <label key={k} className="order-field">
        <span className="field-label">{many ? "Każdy kraj · " : ""}Zestaw {MEDIA.find(([x]) => x === k)![1]} · budżet dzienny ({currency})</span>
        <Input className="h-10 px-3 text-sm" inputMode="decimal" value={common[k]} disabled={busy || !!group || !shownKinds.includes(k)} aria-invalid={shownKinds.includes(k) && !budgetValid(toMinor(common[k]))}
          onChange={(e) => { const v = e.target.value; setCommon((b) => ({ ...b, [k]: v })); reset(); }} /></label>)}</div>
      {error && <StatusNote tone="error" title="Nie udało się">{error}</StatusNote>}
      {group ? <GroupState group={group} markets={markets} onMonitor={onMonitor} busy={busy}
          onRetry={retry.length ? () => void send(retry, `retry:${group.id}:${group.createdAt}:`) : undefined} onAgain={() => { setGroup(null); intent.current = null; }} />
        : <div className="launch-start">
          <label className="automat-check"><input type="checkbox" checked={activate} disabled={busy} onChange={(e) => { setActivate(e.target.checked); reset(); }} /> Uruchom od razu po utworzeniu</label>
          <p className="side-text">{activate ? "Meta zacznie wydawać budżet od razu po sprawdzeniu reklam." : `Odznaczone: ${live.length > 1 ? "kampanie powstaną wstrzymane" : "kampania powstanie wstrzymana"} i nic nie wyda, dopóki ${live.length > 1 ? "ich" : "jej"} nie uruchomisz w tej zakładce.`}</p>
          <Button disabled={!ready || busy} onClick={start}>
            <Rocket /> {busy ? (live.length > 1 ? `Tworzenie kampanii (${countries(live.length)})…` : "Tworzenie…")
              : confirm ? (activate ? `Potwierdź start${live.length > 1 ? ` · ${countries(live.length)}` : ""} · ${zl(total, currency)} dziennie` : `Potwierdź · ${paused(live.length)}${live.length > 1 ? ` · razem ${zl(total, currency)} dziennie` : ""}`)
              : `${label(live.length)}${live.length === 1 && picked[live[0].id]?.length ? ` · ${picked[live[0].id].length}` : ""}`}</Button>
          <p className="side-text">{blocked.length ? `Czeka na: ${blocked.join("; ")}.` : !live.length ? "Zaznacz kraje kampanii." : empty.length ? `Zaznacz kreacje: ${empty.join(", ")}.`
            : live.length > 1 ? `${countries(live.length)}, osobna kampania na każdy, razem ${zl(total, currency)} dziennie${activate ? " od razu po potwierdzeniu" : " — dopiero po „Wznów”"}.`
            : `${plan[0].kinds.length > 1 ? "Zestaw wideo i zestaw zdjęć" : `Jeden zestaw (${MEDIA.find(([k]) => k === plan[0].kinds[0])?.[1]})`}, razem ${zl(total, currency)} dziennie${activate ? " od razu po potwierdzeniu" : " — dopiero po „Wznów”"}.`}</p>
        </div>}
    </div>
    {!live.length && !many && !markets[0]?.creatives.length ? <div className="pane-empty"><span>Brak gotowych kreacji. Zrób kopie reklam konkurencji albo własne kreacje w zakładce <a className="inline-action" href={`#/products/${productId}/creatives`}>Reklamy</a>.</span></div>
      : <ul className="cp-launch-markets" aria-label="Kraje kampanii">{(many ? plan : markets.map((m) => plan.find((p) => p.m.id === m.id) ?? { m, kinds: [], budgets: {} })).map(({ m, kinds, budgets }) => {
        const ids = picked[m.id] ?? [], video = m.creatives.filter((c) => c.media === "video" && ids.includes(c.assetId)).length, b = budgetOf(m.id);
        return <li key={m.id} className="cp-launch-market">
          {many && <div className="cp-launch-market-head">
            <span className="cp-launch-market-name"><MarketFlag market={m} /><strong>{m.name}</strong>
              <small>kierowanie {m.countries.join(", ")} · sklep {host(m.store?.liveUrl)} · {ids.length ? `${video} wideo · ${photos(ids.length - video)}` : "bez kreacji"} · {kinds.length ? kinds.map((k) => `${MEDIA.find(([x]) => x === k)![1]} ${zl(budgets[k] ?? 0, currency)}`).join(" + ") + " dziennie" : "—"}</small></span>
            <span className="cp-launch-market-actions">
              <button type="button" className="inline-action" disabled={busy || !!group} aria-expanded={!!own[m.id]} onClick={() => { reset(); setOwn((o) => { const n = { ...o }; if (n[m.id]) delete n[m.id]; else n[m.id] = { ...common }; return n; }); }}>{own[m.id] ? "Budżet jak wszystkie" : "Zmień budżet"}</button>
              <button type="button" className="inline-action" aria-expanded={grid === m.id} aria-controls={`cp-grid-${m.id}`} onClick={() => setGrid((g) => g === m.id ? null : m.id)}>Kreacje {ids.length}/{m.creatives.length}</button>
            </span>
            {own[m.id] && <div className="cp-budgets">{(kinds.length ? kinds : MEDIA.map(([k]) => k)).map((k) => <label key={k} className="order-field"><span className="field-label">{m.name} · zestaw {MEDIA.find(([x]) => x === k)![1]} ({currency})</span>
              <Input className="h-10 px-3 text-sm" inputMode="decimal" value={b[k]} disabled={busy || !!group} aria-invalid={kinds.includes(k) && !budgetValid(toMinor(b[k]))}
                onChange={(e) => { const v = e.target.value; setOwn((o) => ({ ...o, [m.id]: { ...(o[m.id] ?? common), [k]: v } })); reset(); }} /></label>)}</div>}
          </div>}
          {grid === m.id && (m.creatives.length ? <CreativeGrid id={`cp-grid-${m.id}`} creatives={m.creatives} selected={ids} disabled={busy || !!group} onToggle={(id) => toggleCreative(m.id, id)} />
            : <p className="side-text">Brak gotowych kreacji na ten kraj — zakładka <a className="inline-action" href={`#/products/${productId}/creatives`}>Reklamy</a>.</p>)}
        </li>;
      })}</ul>}
  </div>;
}

/** Kreacje jednego kraju do zaznaczenia (do 10; na stronie kampanii także wybór ulubionych do kampanii tworzonej przez system). */
export function CreativeGrid({ id, creatives, selected, disabled, onToggle }: { id: string; creatives: LaunchCreative[]; selected: string[]; disabled: boolean; onToggle: (id: string) => void }) {
  return <div id={id} className="launch-grid" role="group" aria-label="Kreacje">
    {creatives.map((c) => {
      const on = selected.includes(c.assetId);
      return <button key={c.assetId} type="button" className="launch-card" aria-pressed={on} disabled={disabled} onClick={() => onToggle(c.assetId)} aria-label={`${on ? "Odznacz" : "Wybierz"}: ${c.label}`}>
        {/* Miniatura serwera (zdjęcie albo plakat filmu), nie oryginał — siatka kilkudziesięciu kreacji ładuje się od razu. */}
        <span className="launch-media">{thumbUrl(c.url, 320) ? <img src={thumbUrl(c.url, 320)} alt="" loading="lazy" decoding="async" /> : <ImageOff aria-hidden />}
          <i className="launch-check" aria-hidden>{on && <Check size={14} strokeWidth={3} />}</i>
          {c.favorite && <i className="launch-fav" title="Ulubiona"><Heart size={13} aria-hidden /></i>}</span>
        <span className="launch-text"><small>{c.label}{c.media === "video" ? " · wideo" : ""}{c.favorite ? " · ulubiona" : ""}{c.notes?.length ? <span className="launch-notes" title={c.notes.join("; ")}> · uwagi AI</span> : null}</small>{c.headline && <strong>{c.headline}</strong>}{c.primaryText && <span>{c.primaryText}</span>}</span>
      </button>;
    })}
  </div>;
}

type GroupLine = LaunchGroup["markets"][number];
const hasCampaign = (l: Launch | null) => !!l && (l.status === "completed" || (l.status === "failed" && !!l.metaCampaignId));
/** Stan startu jednego kraju jednym zdaniem (wynik per kraj pakietu). */
function lineText(m: GroupLine): { tone: "good" | "bad" | "info"; text: string } {
  const l = m.launch;
  if (!l) return { tone: "bad", text: `nie ruszyło — ${m.error ?? "spróbuj ponownie"}` };
  if (LAUNCH_RUNNING.has(l.status)) return { tone: "info", text: LAUNCH_STATE[l.status] };
  if (hasCampaign(l)) return { tone: l.status === "completed" ? "good" : incomplete(l) ? "bad" : "info", text: launchLabel(l) };
  return { tone: "bad", text: `${LAUNCH_STATE[l.status]}${l.error ? ` — ${l.error}` : ""}` };
}
// Nota ma jedną linię, więc instrukcja startu stoi pod nią zwykłym tekstem; pod nią wynik każdego kraju.
export function GroupState({ group, markets, busy, onMonitor, onRetry, onAgain }: { group: LaunchGroup; markets: LaunchMarket[]; busy: boolean; onMonitor: () => void; onRetry?: () => void; onAgain: () => void }) {
  const name = (id: string) => markets.find((m) => m.id === id)?.name ?? id;
  const lines = group.markets, one = lines.length === 1 ? lines[0] : null, launch = one?.launch ?? null;
  const running = lines.filter((m) => m.launch && LAUNCH_RUNNING.has(m.launch.status)), made = lines.filter((m) => hasCampaign(m.launch));
  const lost = lines.filter((m) => !hasCampaign(m.launch) && !(m.launch && LAUNCH_RUNNING.has(m.launch.status)));
  const monitor = <button type="button" className="inline-action" onClick={onMonitor}>Gotowe</button>;
  const retry = onRetry ? <button type="button" className="inline-action" disabled={busy} onClick={onRetry}>{busy ? "Ponawianie…" : one ? "Spróbuj ponownie" : `Spróbuj ponownie: ${lost.map((m) => name(m.marketId)).join(", ")}`}</button>
    : <button type="button" className="inline-action" onClick={onAgain}>Spróbuj ponownie</button>;
  const list = !one && <ul className="launch-history cp-group-lines" aria-label="Wynik w krajach">{lines.map((m) => { const t = lineText(m);
    return <li key={m.marketId}><span><MarketFlag market={{ id: m.marketId }} /> {name(m.marketId)}</span><span data-tone={t.tone}>{t.text}</span></li>; })}</ul>;
  const wake = <p className="side-text">Start: uruchom {one ? "ją" : "każdy kraj"} w tej zakładce i potwierdź — ruszą razem z nią jej zestawy i reklamy, potem przegląd reklam w Meta.</p>;
  let head;
  if (running.length) head = <><StatusNote tone="running" title={launch ? LAUNCH_STATE[launch.status] : `Meta tworzy kampanie (${countries(running.length)} z ${lines.length})`}>Trwa kilka minut. Możesz zamknąć ten widok.</StatusNote>
    <p className="side-text">Serwer sam dokończy start i dopisze {one ? "kampanię" : "kampanie"} do monitoringu{group.activate ? "" : " — wstrzymane, bez wydatków"}.</p></>;
  // Start z kampanią w Meta: serwer sam ją dokańcza; jeden konkretny powód dopiero, gdy po 3 próbach czegoś brakuje.
  else if (launch?.status === "failed" && launch.metaCampaignId) head = incomplete(launch)
    ? <StatusNote tone="warning" title="Kampania niepełna" actions={monitor}>{launch.completion?.reason ?? launch.error}</StatusNote>
    : <StatusNote tone="running" title={LAUNCH_STATE.processing} actions={monitor} />;
  else if (!lost.length) head = group.activate ? <StatusNote tone="success" title={one ? "Kampania działa" : `Kampanie działają (${countries(made.length)})`} actions={monitor}>Reklamy przechodzą jeszcze przegląd Meta.</StatusNote>
    : <><StatusNote tone="success" title={one ? "Kampania utworzona — wstrzymana" : `Kampanie utworzone — wstrzymane (${countries(made.length)})`} actions={monitor}>Nic nie wydaje{one ? "" : "ją"}, dopóki {one ? "jej" : "ich"} nie uruchomisz.</StatusNote>{wake}</>;
  else if (made.length) head = <><StatusNote tone="warning" title={`Utworzone dla: ${made.map((m) => name(m.marketId)).join(", ")}`} actions={<>{monitor}{retry}</>}>
    Nie ruszyło dla: {lost.map((m) => name(m.marketId)).join(", ")}. Pozostałe kraje działają niezależnie.</StatusNote>{!group.activate && wake}</>;
  else head = <StatusNote tone="error" title={launch ? LAUNCH_STATE[launch.status] : "Żadna kampania nie wystartowała"} details={launch?.error ?? one?.error ?? undefined} actions={retry}>
    {launch?.error && launch.error.length <= 90 ? launch.error : one && !launch && one.error && one.error.length <= 90 ? one.error : "Nic nie zostało wydane."}</StatusNote>;
  return <>{head}{list}</>;
}
