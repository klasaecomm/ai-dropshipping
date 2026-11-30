import { currentMarketId, marketById } from "../lib/market";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { CircleStop, ExternalLink, Loader2, Monitor, PencilLine, Rocket, RotateCw, Smartphone, Trash2 } from "lucide-react";
import { Button } from "./ui/button";
import { StoreSalePanel, MerchantForm } from "./store-launch-panel";
import { PublishStore, StoreVersions, useStoreVersions } from "./store-versions";
import { Fold, Panes, StatusNote } from "./common";
import {StoreEditControls,editAvailability} from "./store-edit-controls";
import { confirmGeneration, TIME } from "../lib/generation";
import { askConfirm } from "../lib/confirm";
import { blockerNote, type StoreBlocker } from "../../../shared/store-blocker";
export type BuilderCall = (body: Record<string, unknown>) => Promise<any>;
type Template = {
  id: string;
  name: string;
  description: string;
  /** Kadr podglądu szablonu; bez niego (albo gdy plik się nie wczyta) kafelek pokazuje sam opis. */
  poster_url?: string | null;
  source_url?: string;
  /** Żywa strona szablonu: oryginał albo jego strona z hosta sklepów, gdy oryginał nie pozwala się osadzić. */
  embed_url?: string | null;
  coverage: string;
  missing: string[];
  version: string;
};
type Build = {
  id: string;
  status: string;
  build_mode?: string;
  sale_stage?: string;
  template_id?: string;
  candidate_hash?: string;
  can_edit?: boolean;
  /** Sklep bez pracy w toku, publikacji i kupionej domeny można usunąć z listy. */
  can_delete?: boolean;
  can_stop?: boolean;
  can_sell?: boolean;
  can_resume_delivery?: boolean;
  /** Powód wstrzymania z backendu (termin dostawy, niezaliczony odbiór, inne) i „Wznów odbiór” po blokadzie agenta. */
  blocker?: StoreBlocker | null;
  can_resume_review?: boolean;
  /** „Wznów odbiór” bez Opusa: odbiór tej wersji przerwała awaria środowiska albo sklep stanął na limicie odbiorów. */
  can_repeat_review?: boolean;
  /** „Wznów” po awarii środowiska: ta sama sesja, nowa pula automatycznych kontynuacji. */
  can_resume_build?: boolean;
  /** Powód zatrzymania kroku (shared/failure-reason.ts): kategoria, konkret i co sprawdzić. */
  stop_reason?: { title: string; detail: string; hint: string; kind: "renewable" | "human" | "data" } | null;
  /** Sklep czeka na system, nie na Ciebie (backend storeSystemWait): np. odbiór na sprawną przeglądarkę środowiska, z godziną ponowienia. */
  system_wait?: string | null;
  translation_of?: string | null;
  market_id?: string;
  work_in_progress?: boolean;
  edit_mode?: string | null;
  design_completed_at?: string | null;
  candidate_url?: string | null;
  preview_url?: string | null;
  preview_updated_at?: string | null;
  live_url?: string | null;
  error?: string | null;
  created_at?: string;
  display_status?: string;
  /** Ostatnia poprawka z panelu: czeka, w toku, nieudana (z błędem budowy) albo wprowadzona. */
  last_edit?: StoreEditState | null;
  /** Budowa w toku ze stroną przyjmuje uwagi operatora; operator_notes to uwagi bieżącej pracy z ich stanem. */
  can_note?: boolean;
  operator_notes?: OperatorNote[] | null;
  /** Sklep w toku stoi na Twojej decyzji (backend storeOperatorWait) — to nie praca maszyny. */
  operator_wait?: "price" | "shipping" | "domain" | "merchant" | "product" | null;
};
export type StoreEditState = { id: string; status: "pending" | "in_progress" | "failed" | "done"; error?: string | null };
export type OperatorNote = { id: string; notes: string; state: "waiting" | "delivered" | "applied"; created_at?: string; target?: { tag: string; text?: string } | null };
type ProductChoice = { id: string; name: string };
type View = { kind: "build" | "template"; id: string };
type Device = "desktop" | "mobile";
// Dwa tryby: podgląd wizualny (szablon 1:1) i sklep do sprzedaży (to samo + domena, Stripe, poczta, strony prawne).
// Strona sklepu renderuje się w prawdziwej szerokości i skaluje do panelu, żeby był to faktyczny układ desktopu i telefonu.
const DESKTOP_WIDTH = 1440, PHONE_WIDTH = 390, PHONE_HEIGHT = 844, PHONE_BEZEL = 12;
const shortNames: Record<string, string> = { ready: "Gotowy", blocked: "Wstrzymany", failed: "Błąd", awaiting_publish: "Do publikacji" };
// Decyzja, na którą czeka sklep:
// jeden stan w nagłówku, sama decyzja w krokach sprzedaży, bez notki pracy w toku.
const waitNames: Record<NonNullable<Build["operator_wait"]>, string> = { price: "Czeka na cenę", shipping: "Czeka na wysyłkę", domain: "Czeka na domenę", merchant: "Czeka na dane sprzedawcy", product: "Czeka na dane produktu" };
const stateNames: Record<string, string> = { queued: "Oczekiwanie na maszynę", building: "Opus buduje sklep", reviewing: "Codex sprawdza sklep", repairing: "Opus poprawia sklep", awaiting_publish: "Oczekiwanie na zatwierdzenie publikacji", publishing: "Publikowanie sklepu", ready: "Sklep gotowy", blocked: "Budowa wymaga uzupełnienia", failed: "Budowa nie powiodła się" };
const isActive = (build: Build) => !["ready", "blocked", "failed"].includes(build.status);
const pageOf = (build?: Build) => (build && ["building", "repairing"].includes(build.status) ? build.preview_url : null) || build?.candidate_url || build?.live_url || build?.preview_url || null;
// Nieudana albo niedokończona poprawka: sklep z nią wraca na podgląd po odświeżeniu, a historia mówi, co się stało.
const editOpen = (build: Build) => !!build.last_edit && build.last_edit.status !== "done";
const stopped = (build: Build) => ["blocked", "failed"].includes(build.status);
const tone = (build: Build) => build.status === "ready" ? "good" : build.status === "failed" ? "bad" : build.status === "blocked" || build.operator_wait ? "warn" : "info";
const when = (value?: string) => value ? new Date(value).toLocaleString("pl-PL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
const address = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");
/** Przycisk decyzji w lewym panelu: cała szerokość i zawijanie zamiast uciętego napisu. */
const DECISION_BUTTON = "w-full h-auto min-h-9 py-2 whitespace-normal text-left leading-snug";
// Domyślnie pokazujemy najnowszy gotowy sklep, potem najnowszy z jakąkolwiek stroną, a bez sklepu — szablon.
// Rynek: najpierw sklep rynku wybranego w panelu; sklepy innych rynków zostają na liście z oznaczeniem.
const sameMarket = (b: Build) => ((b as Build & { market_id?: string }).market_id ?? "pl-PL") === (currentMarketId() ?? "pl-PL");
/** Kadr szablonu albo zastępnik, gdy kadru nie ma lub plik się nie wczytał — bez pustej ramki zepsutego obrazka. */
function Poster({ src, fallback }: { src?: string | null; fallback: ReactNode }) {
  const [failed, setFailed] = useState("");
  return src && failed !== src ? <img src={src} alt="" loading="lazy" onError={() => setFailed(src)} /> : <>{fallback}</>;
}
const defaultView = (builds: Build[]): View | null => {
  const own = builds.filter(sameMarket);
  const shown = own.find((b) => editOpen(b) && pageOf(b)) ?? own.find((b) => b.status === "ready" && pageOf(b)) ?? own.find((b) => pageOf(b)) ?? own.find(isActive) ?? builds.find((b) => b.status === "ready" && pageOf(b)) ?? builds.find((b) => pageOf(b)) ?? builds.find(isActive);
  return shown ? { kind: "build", id: shown.id } : null;
};
export function StoreTemplatePicker({
  call,
  products,
  initialProductId = "",
  sideTop,
}: {
  call: BuilderCall;
  products: ProductChoice[];
  initialProductId?: string;
  /** Uwagi strony produktu na górze lewego panelu. */
  sideTop?: ReactNode;
}) {
  const [catalog, setCatalog] = useState<Template[]>([]),
    [selected, setSelected] = useState(""),
    [productId, setProductId] = useState(initialProductId);
  const [error, setError] = useState(""),
    [saved, setSaved] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [restoring, setRestoring] = useState(false);
  const [builds, setBuilds] = useState<Build[]>([]),
    [view, setView] = useState<View | null>(null),
    [device, setDevice] = useState<Device>("desktop"),
    [pollError, setPollError] = useState("");
  const operation = useRef<{ key: string; id: string } | null>(null);
  const launchOperation = useRef<{ draft: string; id: string } | null>(null);
  const activeBuild = builds.find(isActive);
  // Postęp trwających budów: jeden odczyt listy naraz, kolejny dopiero po poprzednim.
  useEffect(() => {
    setPollError("");
    if (!productId || !activeBuild) return;
    let alive = true, timer: ReturnType<typeof setTimeout>, deadline: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const d = await Promise.race([call({ action: "list", product_id: productId }), new Promise<never>((_resolve, reject) => { deadline = setTimeout(() => reject(Error("Przekroczono czas odczytu postępu.")), 15000); })]);
        if (alive) { setBuilds(d.builds ?? []); setPollError(""); }
      } catch (e) {
        if (alive) setPollError(e instanceof Error ? e.message : String(e));
      } finally {
        clearTimeout(deadline);
        if (alive) timer = setTimeout(() => void poll(), 5000);
      }
    };
    timer = setTimeout(() => void poll(), 5000);
    return () => { alive = false; clearTimeout(timer); clearTimeout(deadline); };
  }, [call, productId, activeBuild?.id]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    call({ action: "catalog" })
      .then((data) => {
        if (!Array.isArray(data.templates)) throw Error("Nie udało się pobrać katalogu szablonów.");
        if (active) {
          setCatalog(data.templates);
          setSelected((current) => data.templates.some((x: Template) => x.id === current) ? current : (data.templates[0]?.id ?? ""));
        }
      })
      .catch((e) => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [call]);
  useEffect(() => {
    setProductId(initialProductId);
    setSaved("");
  }, [initialProductId]);
  useEffect(() => {
    let active = true;
    operation.current = null;
    setSaved("");
    setBuilds([]);
    setView(null);
    if (!productId) {
      setRestoring(false);
      return;
    }
    setRestoring(true);
    call({ action: "list", product_id: productId })
      .then((data) => {
        if (!active) return;
        const latest = data.drafts?.[0], list: Build[] = data.builds ?? [];
        setBuilds(list);
        setView(defaultView(list));
        if (latest) setSelected(latest.template_id);
      })
      .catch((e) => { if (active) setError(e.message); })
      .finally(() => { if (active) setRestoring(false); });
    return () => { active = false; };
  }, [call, productId]);
  const template = catalog.find((x) => x.id === selected);
  const save = async () => {
    if (busy || !(await confirmGeneration({ title: `Zbudować sklep${template ? ` z szablonu „${template.name}”` : ""}?`,
      creates: "Sklep do sprzedaży: najpierw wygląd i podgląd, potem domena .com, płatności Stripe, poczta i testy. Publikujesz go sam.",
      keeps: builds.length ? "Dotychczasowe sklepy produktu zostają na liście." : undefined, time: TIME.storeBuild,
      scope: (() => { const m = marketById(currentMarketId() ?? "pl-PL"); return m ? `${m.pl.kraj} · ${m.currency}` : undefined; })(), ok: "Zbuduj sklep" }))) return;
    setBusy(true);
    setError("");
    setSaved("");
    const key = JSON.stringify([productId, selected]);
    if (operation.current?.key !== key) operation.current = { key, id: crypto.randomUUID() };
    try {
      // Bez uwag: dla produktów z ai backend i tak ich nie przekazuje kreatorowi (decyzja „kreator bez historii”).
      const result = await call({ action: "save", product_id: productId, template_id: selected, notes: "", request_id: operation.current.id });
      if (launchOperation.current?.draft !== result.draft.id) launchOperation.current = { draft: result.draft.id, id: crypto.randomUUID() };
      // Jeden przycisk: zawsze sklep do sprzedaży — wygląd z tego samego kreatora co podgląd, potem domena i integracje.
      const launched = await call({ action: "launch", product_id: productId, draft_id: result.draft.id, request_id: launchOperation.current!.id, build_mode: "full" });
      const build: Build = { template_id: selected, created_at: new Date().toISOString(), ...launched.build };
      setBuilds((current) => [build, ...current.filter((b) => b.id !== build.id)]);
      setView({ kind: "build", id: build.id });
      setSaved("Uruchomiono budowę sklepu. Najpierw wygląd i podgląd, potem domena oraz integracje.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Nie udało się zapisać.");
    } finally {
      setBusy(false);
    }
  };
  const refreshBuilds = async () => { const data=await call({action:"list",product_id:productId});setBuilds(data.builds??[]); };
  // Wersje krajów: odczyt od nowa, gdy zmienia się lista sklepów (nowa wersja, inny stan).
  const versions = useStoreVersions(call, productId, builds.map((b) => `${b.id}:${b.status}`).join());
  // Sklep, którego krok „Publikacja” ma teraz „Opublikuj” (StoreSalePanel, także ponowienie bramki publikacji).
  const [panelPublish, setPanelPublish] = useState("");
  // „Potwierdzam 14 dni” poza przygotowaniem sprzedaży: potwierdzenie dla bieżącej oferty i poprawka.
  // Okno mówi wprost: to deklaracja operatorki, nie wynik sprawdzenia AliExpress, i płatna poprawka, nie odebrany sklep.
  const confirmDelivery = async (build: Build) => {
    if (!(await confirmGeneration({ title: `Potwierdzić dostawę do 14 dni dla sklepu ${nameOf(build.template_id)}?`,
      creates: "Twoja deklaracja, że wybrana oferta i wariant z zakładki AliExpress dowożą do Polski w 14 dni (to nie jest wynik sprawdzenia AliExpress), oraz płatna poprawka Opusa w tej samej sesji, a po niej nowy odbiór Codexa z zakupem testowym.",
      keeps: "Wygląd, domena, cena i dotychczasowe raporty. Sklep nie jest odebrany, dopóki nowy odbiór go nie zaliczy.", time: TIME.storeEdit, ok: "Potwierdzam i zlecam poprawkę" }))) return;
    setBusy(true);setError("");
    try {await call({action:"confirm_delivery",build_id:build.id,product_id:productId});await refreshBuilds();setSaved("Termin potwierdzony dla bieżącej oferty. Sklep kontynuuje — agent dostał tę informację.");}
    catch(e){setError(e instanceof Error?e.message:"Nie udało się potwierdzić terminu.");}
    finally{setBusy(false);}
  };
  // „Wznów odbiór”: serwer przetwarza ostatnią paczkę Opusa, a Codex robi odbiór z zakupem testowym.
  // Po awarii środowiska odbioru albo limicie odbiorów — sam nowy odbiór tej samej wersji, bez Opusa.
  const resumeReview = async (build: Build) => {
    if (!(await confirmGeneration({ title: `Wznowić odbiór sklepu ${nameOf(build.template_id)}?`, creates: build.can_repeat_review
        ? "Nowy odbiór Codexa tej samej wersji sklepu, w nowej sesji, z zakupem testowym w sandboxie Stripe. Bez poprawek Opusa; jeśli narzędzia znów zawiodą, odbiór sam się powtórzy później."
        : "Sprawdzenia serwera ostatniej wersji od Opusa i nowy odbiór Codexa z zakupem testowym w sandboxie Stripe. Co serwer albo odbiór odrzuci, Opus poprawia w tej samej sesji.",
      keeps: "Wygląd, domena, cena i dotychczasowe raporty zostają.", time: TIME.storeReview, ok: "Wznów odbiór" }))) return;
    setBusy(true);setError("");
    try {await call({action:"resume_review",build_id:build.id,product_id:productId});await refreshBuilds();setSaved("Wznowiono odbiór tego samego sklepu.");}
    catch(e){setError(e instanceof Error?e.message:"Nie udało się wznowić odbioru.");}
    finally{setBusy(false);}
  };
  const resumeDelivery = async (build: Build) => {
    if (!(await confirmGeneration({ title: `Potwierdzić dostawę do 14 dni i wznowić sklep ${nameOf(build.template_id)}?`,
      creates: "Twoja deklaracja, że wybrana oferta i wariant z zakładki AliExpress dowożą do Polski w 14 dni (to nie jest wynik sprawdzenia AliExpress), oraz wznowienie przygotowania sprzedaży: płatna praca Opusa, potem odbiór Codexa z zakupem testowym.",
      keeps: "Wygląd i domena. Sklep nie jest odebrany, dopóki odbiór go nie zaliczy.", time: TIME.storeBuild, ok: "Potwierdzam i wznawiam" }))) return;
    setBusy(true);setError("");
    try {await call({action:"resume_delivery",build_id:build.id,product_id:productId});await refreshBuilds();setSaved("Wznowiono ten sam sklep. Wygląd i domena zostają; termin potwierdzono dla wybranej oferty.");}
    catch(e){setError(e instanceof Error?e.message:"Nie udało się wznowić sprzedaży.");}
    finally{setBusy(false);}
  };
  // „Usuń sklep”: stare sklepy testowe znikają z listy; pokazany sklep wraca do domyślnego widoku.
  // „Przerwij budowę”: budowa w toku staje, a potem można ją usunąć koszem.
  const stop = async (build: Build) => {
    if (!(await askConfirm(`Przerwać budowę sklepu ${nameOf(build.template_id)} z ${when(build.created_at)}? Agent przestanie pracować, a sklep będzie można potem usunąć.`))) return;
    setError("");
    try {
      await call({ action: "stop", build_id: build.id, product_id: productId });
      await refreshBuilds();
    } catch (e) { setError(e instanceof Error ? e.message : "Nie udało się przerwać budowy."); }
  };
  // „Zrób z tego sklep do sprzedaży”: gotowy podgląd zostaje wyglądem sklepu, dochodzi sprzedaż.
  const toSale = async (build: Build) => {
    if (!(await confirmGeneration({ title: `Zrobić z podglądu ${nameOf(build.template_id)} sklep do sprzedaży?`, creates: "Propozycje domeny .com, płatności, poczta i pełne testy sklepu.",
      keeps: "Wygląd zostaje; publikujesz go sam.", time: TIME.storeBuild, ok: "Zrób sklep do sprzedaży" }))) return;
    setError("");
    try {
      await call({ action: "to_sale", build_id: build.id, product_id: productId });
      await refreshBuilds();
      setSaved("Podgląd przechodzi w sklep do sprzedaży: najpierw propozycje domeny do zatwierdzenia, potem sprzedaż i testy.");
    } catch (e) { setError(e instanceof Error ? e.message : "Nie udało się zamienić podglądu w sklep do sprzedaży."); }
  };
  const remove = async (build: Build) => {
    if (!(await askConfirm(`Usunąć sklep ${nameOf(build.template_id)} z ${when(build.created_at)}? Zniknie z listy i podglądu.`))) return;
    setError("");
    try {
      await call({ action: "delete", build_id: build.id, product_id: productId });
      const list: Build[] = (await call({ action: "list", product_id: productId })).builds ?? [];
      setBuilds(list);
      if (view?.kind === "build" && view.id === build.id) setView(defaultView(list));
    } catch (e) { setError(e instanceof Error ? e.message : "Nie udało się usunąć sklepu."); }
  };
  const shownBuild = view?.kind === "build" ? builds.find((b) => b.id === view.id) : undefined;
  const shownTemplate = catalog.find((t) => t.id === (shownBuild ? shownBuild.template_id : view?.kind === "template" ? view.id : selected));
  const nameOf = (id?: string) => catalog.find((t) => t.id === id)?.name ?? id ?? "Szablon";
  // Po nieudanym odczycie nie pokazujemy starego postępu jako aktualnego.
  const progress = (build: Build) => pollError && isActive(build) ? "Brak aktualnego odczytu postępu" : build.display_status || stateNames[build.status] || build.status;
  // Jedno „Opublikuj”: zgoda na cały produkt — sklep główny i gotowe wersje krajów
  // teraz, kolejne same po odbiorze. Stoi w kroku „Publikacja” pokazanego sklepu, gdy ten czeka; inaczej pod listą wersji, gdy czekają
  // inne wersje, a zgody jeszcze nie ma. Skutek widać przy tym przycisku, który go wywołał.
  const publishable = versions.data?.publishable ?? [];
  const shownWaits = shownBuild?.build_mode === "full" && (panelPublish === shownBuild.id || shownBuild.status === "awaiting_publish" || publishable.some((p) => p.build_id === shownBuild.id));
  const publishBelow = publishable.length && !shownWaits && !versions.data?.consent ? <PublishStore busy={versions.publishing} onClick={() => void versions.publishStore(refreshBuilds)} /> : null;
  const stateOf = (b: Build) => b.last_edit?.status==="failed"?"Poprawka nieudana":b.operator_wait?waitNames[b.operator_wait]:b.system_wait?"Czeka na środowisko":b.sale_stage==="setup"&&!b.work_in_progress?"Wygląd gotowy":shortNames[b.status] ?? (isActive(b) ? "W budowie" : b.status);
  // Termin dostawy tylko z klasyfikacji backendu: „mają dostawać FORCE_SOURCE” w raporcie o webhooku to nie termin dostawy.
  const deliveryStop = !shownBuild?.can_resume_delivery && shownBuild?.status === "blocked" && shownBuild.blocker?.kind === "delivery";
  // Nowy sklep: szablon i „Zbuduj sklep”. Bez sklepów sekcja jest otwarta, z nimi zwinięta (rzadka decyzja).
  const newStore = (
    <div className="sts-panel" role="group" aria-label="Nowy sklep">
      {products.length > 1 && (
        <label className="sts-field">
          <span>Produkt</span>
          <select value={productId} disabled={busy || restoring} onChange={(e) => { setProductId(e.target.value); setSaved(""); }}>
            <option value="">Wybierz produkt</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      <div className="sts-field">
        <span>Szablon</span>
        <div className="sts-templates" aria-label="Szablony">
          {catalog.map((t) => (
            <button key={t.id} type="button" disabled={busy || restoring} aria-pressed={selected === t.id} title={t.name}
              onClick={() => { setSelected(t.id); setView({ kind: "template", id: t.id }); setSaved(""); }}>
              <Poster src={t.poster_url} fallback={t.description ? <small className="sts-template-text">{t.description}</small> : null} />
              <span>{t.name}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="sts-launch">
        <Button className="sts-save" disabled={busy || restoring || !!activeBuild || !template || !productId} onClick={() => void save()}>
          {busy ? <><Loader2 className="animate-spin" /> Uruchamianie…</> : `Zbuduj sklep${template ? ` · ${template.name}` : ""}`}
        </Button>
        {!activeBuild && <p className="sts-hint">Najpierw wygląd, potem domena, płatności, poczta i testy. Publikujesz sam.</p>}
      </div>
    </div>
  );
  // Ten sam układ paneli co reszta produktu. Po lewej w kolejności pracy: stan pokazanego sklepu
  // i jego następna decyzja, kroki sprzedaży, wersje krajów; lista sklepów, nowy sklep i dane sprzedawcy zwinięte.
  return (
    <Panes className="store-studio" sideLabel="Nasz sklep" mainLabel="Podgląd sklepu" fill side={<>
      {sideTop}
      <div className="stage-head"><h2>Nasz sklep</h2>{shownBuild && <span className="sts-state" data-tone={tone(shownBuild)} title={progress(shownBuild)}>{stateOf(shownBuild)}</span>}</div>
      {shownBuild && <p className="stage-summary">{nameOf(shownBuild.template_id)} · {when(shownBuild.created_at)}{(() => { const m = marketById(shownBuild.market_id ?? "pl-PL"); return m ? ` · ${m.pl.kraj}` : ""; })()}{shownBuild.translation_of ? " · wersja językowa" : ""}</p>}
      {error && <StatusNote tone="error" title={error} />}
      {/* Postęp pracy w toku; sklep czekający na Twoją publikację to decyzja w krokach, nie praca w toku. */}
      {/* Sklep czekający na system (odbiór na sprawną przeglądarkę środowiska): spokojny stan z godziną, bez decyzji. */}
      {activeBuild && activeBuild.status !== "awaiting_publish" && !activeBuild.operator_wait && <StatusNote className="sts-progress" tone={activeBuild.system_wait ? "info" : "running"} title={progress(activeBuild)}>{activeBuild.system_wait ? `${nameOf(activeBuild.template_id)} · ruszy sam, nic nie musisz robić` : nameOf(activeBuild.template_id)}</StatusNote>}
      {pollError && <p className="sts-hint">{pollError}</p>}
      {saved && <p className="sts-hint" role="status">{saved}</p>}
      {loading ? <p role="status" className="sts-loading side-text">Wczytywanie szablonów…</p> : <>
        {shownBuild?.can_sell && <Button size="sm" variant="outline-primary" className="justify-self-start" onClick={() => void toSale(shownBuild)}><Rocket /> Zrób z tego sklep do sprzedaży</Button>}
        {/* Wąski lewy panel: krótki napis na całą szerokość, zawijany zamiast uciętego. */}
        {deliveryStop && <div className="sts-decision"><p className="sts-hint">Sklep stoi na terminie dostawy. Potwierdzenie to Twoja deklaracja ze strony oferty (dostawa do Polski w 14 dni), nie wynik sprawdzenia AliExpress. Uruchamia płatną poprawkę i nowy odbiór — to jeszcze nie odebrany sklep.</p><Button size="sm" variant="outline-primary" className={DECISION_BUTTON} disabled={busy} onClick={() => void confirmDelivery(shownBuild!)}><RotateCw /> Potwierdzam 14 dni — kontynuuj</Button></div>}
        {shownBuild?.can_resume_review && <div className="sts-decision"><p className="sts-hint">{shownBuild.can_repeat_review ? "Odbiór tej wersji przerwała awaria narzędzi środowiska albo sklep stanął na limicie odbiorów. Codex zrobi nowy odbiór tej samej wersji z zakupem testowym — bez poprawek Opusa." : "Opus zatrzymał się po odbiorze. Gdy przyczyna jest usunięta, serwer sprawdzi jego ostatnią wersję, a Codex zrobi nowy odbiór z zakupem testowym."}</p><Button size="sm" variant="outline-primary" disabled={busy} onClick={() => void resumeReview(shownBuild)}><RotateCw /> Wznów odbiór</Button></div>}
        {shownBuild?.can_resume_delivery && <div className="sts-decision"><p className="sts-hint">Potwierdzenie to Twoja deklaracja ze strony wybranej oferty (dostawa do Polski w 14 dni), nie wynik sprawdzenia AliExpress; dotyczy tylko tej oferty i wariantu. Wznawia płatną pracę nad tym samym sklepem, potem odbiór.</p><Button size="sm" variant="outline-primary" className={DECISION_BUTTON} disabled={busy} onClick={() => void resumeDelivery(shownBuild)}><RotateCw /> Potwierdzam 14 dni — wznów</Button></div>}
        {/* Opublikowany sklep do sprzedaży: następny krok to kampania z wybranymi kreacjami. */}
        {shownBuild?.build_mode === "full" && shownBuild.status === "ready" && shownBuild.live_url &&
          <Button size="sm" className="justify-self-start" onClick={() => { window.location.hash = `/campaigns/new/${productId}`; }}><Rocket /> Uruchom kampanię</Button>}
        {shownBuild?.build_mode === "full" && <StoreSalePanel call={call} buildId={shownBuild.id} productId={productId} publishing={versions.publishing} notice={versions.notice?.panel === shownBuild.id ? versions.notice : null} onCanPublish={setPanelPublish}
          onPublish={(sale) => versions.publishStore(refreshBuilds, { shown: { id: shownBuild.id, market_id: shownBuild.market_id }, sale })} />}
        {productId && <StoreVersions view={versions.data} error={versions.error} notice={versions.notice?.panel ? null : versions.notice} shownId={shownBuild?.id}
          publishAll={publishBelow} onRevoke={() => void versions.revoke()} onShow={(id) => setView({ kind: "build", id })} />}
        {builds.length > 0 && <Fold className="sts-builds" title="Twoje sklepy" count={builds.length} label="Twoje sklepy">
          <ul className="sts-history" aria-label="Historia sklepów">
            {builds.map((b) => {
              const poster = catalog.find((t) => t.id === b.template_id)?.poster_url;
              return (
                <li key={b.id}>
                  <button type="button" aria-current={shownBuild?.id === b.id ? "true" : undefined} onClick={() => setView({ kind: "build", id: b.id })}>
                    <Poster src={poster} fallback={<i className="sts-history-blank" />} />
                    <span className="sts-history-main">
                      <strong>{nameOf(b.template_id)}</strong>
                      <small>{when(b.created_at)}{(() => { const m = marketById(b.market_id ?? "pl-PL"); return m ? ` · ${m.pl.kraj} · ${m.currency}` : ""; })()}</small>
                    </span>
                    <span className="sts-state" data-tone={tone(b)} title={progress(b)}>{stateOf(b)}{b.translation_of ? " · wersja językowa" : b.build_mode === "full" ? " · sprzedaż" : ""}</span>
                  </button>
                  {b.can_stop && <button type="button" className="sts-history-delete" aria-label={`Przerwij budowę ${nameOf(b.template_id)}`} title="Przerwij budowę" onClick={() => void stop(b)}><CircleStop size={15} /></button>}
                  {b.can_delete && <button type="button" className="sts-history-delete" aria-label={`Usuń sklep ${nameOf(b.template_id)}`} title="Usuń sklep" onClick={() => void remove(b)}><Trash2 size={15} /></button>}
                </li>
              );
            })}
          </ul>
        </Fold>}
        <Fold className="sts-new" title="Nowy sklep" label="Nowy sklep" open={!builds.length && !restoring || view?.kind === "template" || undefined}>{newStore}</Fold>
        {!(shownBuild?.build_mode==='full'&&shownBuild.sale_stage==='design')&&<MerchantForm call={call} />}
      </>}
    </>}>
      {!loading && <StorePreview key={shownBuild?.id??"template"} call={call} productId={productId} onChanged={refreshBuilds} build={shownBuild} template={restoring ? undefined : shownTemplate} waiting={restoring} device={device} onDevice={setDevice} progress={shownBuild ? progress(shownBuild) : ""} />}
    </Panes>
  );
}
// Podgląd to zawsze żywa strona w iframe — sklep albo szablon 1:1, bez nagrania.
// `waiting`: sklepy produktu jeszcze się wczytują — nie pokazujemy w tym czasie szablonu, który zaraz by zniknął.
function StorePreview({ call, productId, onChanged, build, template, waiting, device, onDevice, progress }: { call:BuilderCall;productId:string;onChanged:()=>Promise<void>; build?: Build; template?: Template; waiting: boolean; device: Device; onDevice: (device: Device) => void; progress: string }) {
  // „Wznów” sklepu zatrzymanego przez środowisko: kontynuacja tej samej sesji, bez nowej budowy i bez kosztu dostawców.
  const [resume, setResume] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const resumeBuild = async (target: Build) => {
    setResume({ busy: true });
    try { await call({ action: "resume_build", build_id: target.id, product_id: productId }); await onChanged(); setResume({ busy: false }); }
    catch (e) { setResume({ busy: false, error: e instanceof Error ? e.message : "Nie udało się wznowić." }); }
  };
  const [reload, setReload] = useState(0);
  // Edycja na żądanie: podgląd zajmuje całą wysokość, „Edytuj” w pasku otwiera panel nad podglądem.
  const [editing, setEditing] = useState(false);
  const frame=useRef<HTMLIFrameElement>(null),[channel]=useState(()=>crypto.randomUUID());
  const page = pageOf(build);
  const live = waiting ? null : page ?? template?.embed_url ?? null;
  const studioSrc=live&&page?(()=>{const u=new URL(live);u.searchParams.set("__studio",channel);return u.href;})():live;
  const building=build?.work_in_progress??(!!build&&["building","repairing","reviewing"].includes(build.status));
  const external = page ?? template?.source_url ?? template?.embed_url ?? null;
  const title = page ? `Sklep · szablon ${template?.name ?? ""}`.trim() : template ? `Szablon ${template.name}` : "Podgląd";
  const working = !!page && page === build?.preview_url;
  const meta = working ? `Podgląd w trakcie budowy · aktualizacja ${when(build?.preview_updated_at ?? undefined)}` : page
    ? `${build!.sale_stage === "setup" ? "Wygląd do sprzedaży" : build!.status === "ready" ? "Gotowy sklep" : "Wersja do odbioru"} · ${when(build!.created_at)}`
    : live ? "Strona szablonu na żywo" : "";
  return (
    <div className={`sts-preview${building?" sts-preview-building":""}`}>
      <div className="sts-toolbar">
        <div className="sts-title"><strong>{title}</strong><span>{meta}</span></div>
        <div className="sts-tools">
          <div className="sts-segmented" role="group" aria-label="Widok podglądu">
            <button type="button" aria-pressed={device === "desktop"} onClick={() => onDevice("desktop")}><Monitor size={15} /> Desktop</button>
            <button type="button" aria-pressed={device === "mobile"} onClick={() => onDevice("mobile")}><Smartphone size={15} /> Mobile</button>
          </div>
          {build && page && (() => { const { live: noting, enabled } = editAvailability(build, studioSrc!); const working = build.last_edit && ["pending", "in_progress"].includes(build.last_edit.status);
            return <Button type="button" size="sm" variant={editing ? "soft" : "outline"} className="sts-edit-toggle" aria-pressed={editing} aria-expanded={editing}
              title={enabled ? (noting ? "Uwagi do trwającej budowy" : "Popraw sklep: opisz albo wskaż element") : "Poprawki po zakończeniu budowy i sprawdzeniu strony"} onClick={() => setEditing((v) => !v)}>
              {working ? <Loader2 size={15} className="animate-spin" /> : <PencilLine size={15} />}{noting ? "Uwagi" : working ? "Poprawka w toku" : "Edytuj"}</Button>; })()}
          {live && <button type="button" className="sts-icon" aria-label="Odśwież podgląd" title="Odśwież" onClick={() => setReload((n) => n + 1)}><RotateCw size={16} /></button>}
          {external && <a className="sts-icon" href={external} target="_blank" rel="noreferrer" aria-label="Otwórz w nowej karcie" title="Otwórz w nowej karcie"><ExternalLink size={16} /></a>}
        </div>
      </div>
      {building&&page&&<div className="sts-build-note" role="status"><Loader2 size={15} className="animate-spin"/><span><strong>{build?.edit_mode?"Wprowadzamy Twoje poprawki":"Sklep jest w trakcie budowy"}</strong>{build?.can_note?"Możesz już przeglądać stronę i dodawać do niej uwagi.":"Możesz już przeglądać stronę."} Kolejne zmiany pojawią się automatycznie.</span><i/></div>}
      {/* Wstrzymana budowa ze stroną też pokazuje powód nad podglądem: dotąd błąd był widoczny tylko bez strony. */}
      {/* Wstrzymany sklep: na wierzchu konkretny problem i następny krok, pełny raport agenta w „Szczegóły”. */}
      {build && (!page || (stopped(build) && (!!build.error || build.last_edit?.status === "failed"))) && (() => {
        // Nieudana poprawka mówi własnym błędem, nie raportem odbioru.
        const note = stopped(build) ? blockerNote(build.last_edit?.status === "failed" ? { ...build, blocker: null } : build) : null;
        // Zatrzymane przez środowisko: kategoria w tytule, konkret w linii, co sprawdzić w „Szczegóły”, jedno „Wznów”.
        const stop = stopped(build) ? build.stop_reason : null;
        return <StatusNote className="sts-banner" tone={isActive(build) && !build.operator_wait ? "running" : tone(build) === "bad" ? "error" : tone(build) === "warn" ? "warning" : "info"}
          title={isActive(build) ? progress : stop ? stop.title : build.last_edit?.status === "failed" ? "Poprawka nie powiodła się" : note?.title ?? stateNames[build.status] ?? build.status}
          actions={stop && build.can_resume_build ? <button type="button" className="inline-action" disabled={resume.busy} onClick={() => void resumeBuild(build)}>{resume.busy ? "Wznawianie…" : "Wznów"}</button> : undefined}
          details={stop ? <>{stop.hint && <p>{stop.hint}</p>}{build.error && <p>{build.error}</p>}</> : note ? (build.error && build.error !== note.text ? build.error : undefined) : !isActive(build) && build.error && build.error.length > 90 ? build.error : undefined}>
          {isActive(build) ? "Robocza strona pojawi się tutaj, gdy powstanie pierwsza wersja — na razie widzisz szablon." : stop ? resume.error ?? (stop.detail || undefined) : note ? note.text : build.error || undefined}
        </StatusNote>; })()}
      {/* Panel edycji leży nad podglądem (bez zmiany rozmiaru ramki): otwarcie i zamknięcie nie przeładowuje strony ani jej przewinięcia. */}
      <div className="sts-stage-wrap">
      {build&&page&&<StoreEditControls key={build.id} build={build} src={studioSrc!} frame={frame} frameVersion={`${device}:${reload}`} channel={channel} call={call} productId={productId} onChanged={onChanged} open={editing} onClose={() => setEditing(false)}/>}
      <DeviceStage device={device} live={!!live} address={page ? address(page) : template ? address(template.source_url ?? template.embed_url ?? template.name) : ""} href={external}>
        {(width, height) => live ? (
          <LiveFrame frame={frame} key={`${live}:${device}:${reload}`} src={studioSrc!} width={width} height={height} title={title} />
        ) : waiting ? (
          <p className="sts-frame-loading" role="status"><span><Loader2 size={16} className="animate-spin" /> Wczytywanie sklepu…</span></p>
        ) : <p className="sts-empty">{template ? "Strona szablonu jest chwilowo niedostępna." : "Wybierz szablon."}</p>}
      </DeviceStage>
      </div>
    </div>
  );
}
// Szerokość klasycznego paska przewijania (0 przy pływających paskach macOS i na telefonach).
let gutterWidth: number | undefined;
const scrollbarGutter = () => {
  if (gutterWidth === undefined) {
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;top:-9999px;width:100px;height:100px;overflow:scroll";
    document.body.append(probe);
    gutterWidth = probe.offsetWidth - probe.clientWidth;
    probe.remove();
  }
  return gutterWidth;
};
// Panel stoi, gdy kursor jest nad żywą stroną. Inaczej Chrome po dojechaniu do góry albo dołu strony w iframe
// przekazuje kolejne ruchy kółka panelowi i przewija cały system zamiast sklepu.
function usePanelScrollLock() {
  const locked = useRef(false);
  const lock = useCallback((on: boolean) => {
    if (locked.current === on) return;
    locked.current = on;
    const root = document.documentElement;
    // Zarezerwowane miejsce po pasku panelu, żeby układ nie skakał o jego szerokość.
    root.style.scrollbarGutter = on && root.scrollHeight > root.clientHeight ? "stable" : "";
    root.style.overflow = on ? "hidden" : "";
  }, []);
  useEffect(() => {
    const release = () => { if (document.hidden) lock(false); };
    document.addEventListener("visibilitychange", release);
    return () => { document.removeEventListener("visibilitychange", release); lock(false); };
  }, [lock]);
  return lock;
}
function LiveFrame({ frame, src, width, height, title }: { frame:RefObject<HTMLIFrameElement|null>; src: string; width: number; height: number; title: string }) {
  const [loaded, setLoaded] = useState(false);
  const [gutter] = useState(scrollbarGutter);
  // Ciężkie strony (filmy, 3D) kończą ładowanie długo po tym, jak już je widać — plakietka nie czeka dłużej niż 6 s.
  useEffect(() => { const timer = setTimeout(() => setLoaded(true), 6000); return () => clearTimeout(timer); }, []);
  return <>
    {!loaded && <p className="sts-frame-loading" role="status"><span><Loader2 size={16} className="animate-spin" /> Wczytywanie strony…</span></p>}
    {/* Strona jest szersza o pasek przewijania, który ramka ucina — widać ją jak na telefonie, bez paska. */}
    <iframe ref={frame} src={src} title={title} style={{ width: width + gutter, height }} onLoad={() => setLoaded(true)} referrerPolicy="no-referrer" allow="autoplay; fullscreen"
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox" />
  </>;
}
/** Ramka przeglądarki 1440 px albo telefonu 390×844 przeskalowana do miejsca w panelu. */
function DeviceStage({ device, live, address, href, children }: { device: Device; live: boolean; address: string; href: string | null; children: (width: number, height: number) => ReactNode }) {
  const area = useRef<HTMLDivElement>(null);
  const lock = usePanelScrollLock();
  // Zmiana widoku podmienia ramkę pod kursorem, więc jej pointerleave już nie przyjdzie.
  useEffect(() => lock(false), [device, live, lock]);
  const hover = live ? { onPointerEnter: (e: { pointerType: string }) => { if (e.pointerType !== "touch") lock(true); }, onPointerLeave: () => lock(false) } : {};
  const [box, setBox] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const update = () => setBox({ width: el.clientWidth, height: el.clientHeight });
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [device]);
  if (device === "desktop") {
    const scale = box.width ? box.width / DESKTOP_WIDTH : 1;
    return (
      <div className="sts-stage">
        <div className="sts-browser" {...hover}>
          <div className="sts-browser-bar"><i /><i /><i />{href ? <a href={href} target="_blank" rel="noreferrer">{address}</a> : <span>{address}</span>}</div>
          <div className="sts-viewport" ref={area}>
            <div className="sts-scaled" style={{ width: DESKTOP_WIDTH, height: box.height ? box.height / scale : "100%", transform: `scale(${scale})`, ["--sts-scale" as string]: scale }}>
              {children(DESKTOP_WIDTH, box.height ? box.height / scale : 900)}
            </div>
          </div>
        </div>
      </div>
    );
  }
  const outerWidth = PHONE_WIDTH + 2 * PHONE_BEZEL, outerHeight = PHONE_HEIGHT + 2 * PHONE_BEZEL;
  const scale = box.width && box.height ? Math.min(1, (box.height - 24) / outerHeight, (box.width - 24) / outerWidth) : 1;
  return (
    <div className="sts-stage">
      <div className="sts-phone-area" ref={area}>
        <div style={{ width: outerWidth * scale, height: outerHeight * scale }}>
          <div className="sts-phone" {...hover} style={{ width: outerWidth, height: outerHeight, padding: PHONE_BEZEL, transform: `scale(${scale})`, ["--sts-scale" as string]: scale }}>
            <div className="sts-phone-screen">{children(PHONE_WIDTH, PHONE_HEIGHT)}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
