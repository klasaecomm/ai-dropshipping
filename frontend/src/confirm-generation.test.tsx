// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { askConfirm } from "./lib/confirm";
import { confirmGeneration, perCountry } from "./lib/generation";
import { loadMarkets } from "./lib/market";
import { ProductWorkspace } from "./components/visual-product-workspace";
import { BrandView, brandChangeSpec } from "./components/research-brand";
import { explainIssue } from "./lib/issues";

// Potwierdzenia zleceń:
// okno na przyciemnionym tle mówi, co powstanie, co zostaje, ile trwa, zakres i koszt; anulowanie nie wysyła nic, zgoda — jedno zlecenie.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setTimeout(r, 0)); };
const dialog = () => document.querySelector<HTMLElement>(".app-confirm");
const answer = async (yes: boolean) => { await act(async () => { dialog()!.querySelector<HTMLButtonElement>(yes ? ".app-confirm-yes" : ".app-confirm-no")!.click(); await flush(); }); };
beforeEach(() => { host = document.createElement("div"); host.id = "root"; document.body.append(host); root = createRoot(host); sessionStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); document.querySelectorAll(".app-confirm").forEach(n => n.remove()); vi.restoreAllMocks(); });

it("okno zlecenia: tytuł z czasownikiem, fakty, przycisk z czasownikiem; Anuluj i Esc zwracają false, tło nieaktywne, fokus wraca", async () => {
  const trigger = document.createElement("button"); trigger.textContent = "Zrób"; document.body.append(trigger); trigger.focus();
  let answerValue: boolean | null = null;
  void confirmGeneration({ title: "Wygenerować 3 kreacje?", creates: "3 nowe kreacje", keeps: "Galeria zostaje", time: "zwykle 5–10 min", scope: "🇵🇱 Polska", ok: "Generuj 3 kreacje" }).then(v => { answerValue = v; });
  await act(flush);
  const box = dialog()!.querySelector<HTMLElement>(".app-confirm-box")!;
  expect(box.getAttribute("role")).toBe("dialog");expect(box.getAttribute("aria-modal")).toBe("true");
  expect(document.getElementById(box.getAttribute("aria-labelledby")!)!.textContent).toBe("Wygenerować 3 kreacje?");
  expect([...box.querySelectorAll("dt")].map(d => d.textContent)).toEqual(["Powstanie", "Zostaje", "Czas", "Zakres"]);
  expect(box.querySelector(".app-confirm-yes")!.textContent).toBe("Generuj 3 kreacje");
  // Zlecenie nie zatwierdza się samym Enterem: fokus na oknie, tło wyłączone.
  expect(document.activeElement).toBe(box);
  expect(host.hasAttribute("inert")).toBe(true);
  // Tab krąży w oknie.
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); });
  expect(document.activeElement?.className).toBe("app-confirm-no");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); });
  expect(document.activeElement?.className).toBe("app-confirm-yes");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await flush(); });
  expect(answerValue).toBe(false);
  expect(dialog()).toBeNull();expect(host.hasAttribute("inert")).toBe(false);
  expect(document.activeElement).toBe(trigger);
  trigger.remove();
});

it("jedno okno naraz: drugie wywołanie w trakcie odpowiada false; drugie kliknięcie podwójnego kliknięcia nie jest zgodą", async () => {
  const first = askConfirm({ title: "Szukać ponownie?", ok: "Szukaj ponownie" });
  expect(await askConfirm({ title: "Szukać ponownie?", ok: "Szukaj ponownie" })).toBe(false);
  expect(document.querySelectorAll(".app-confirm")).toHaveLength(1);
  const yes = dialog()!.querySelector<HTMLButtonElement>(".app-confirm-yes")!;
  yes.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
  expect(dialog()).not.toBeNull();
  yes.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  expect(await first).toBe(true);
  // Kliknięcie w przyciemnione tło anuluje (nic nie zleca).
  const third = askConfirm({ title: "Pobrać pliki?", ok: "Pobierz pliki" });
  dialog()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(await third).toBe(false);
});

it("kraje i koszt: praca na każdy kraj pokazuje kraje i mnożnik kosztu", () => {
  expect(perCountry(["pl-PL"]).cost).toBeUndefined();
  const two = perCountry(["pl-PL", "de-DE"]);
  expect(two.scope).toContain("2 kraje");expect(two.cost).toBe("osobno dla każdego kraju — koszt × 2");
});

// Marka (zgodnie z backendem brandMode): wybór zapisanego zestawu i przywrócenie logo nic nie rysują — bez pytania.
it("marka: zmiana nazwy, nowe zestawy i przemalowanie starszego logo pytają; wybór zapisanego zestawu i logo — nie", () => {
  const sets = { name: "Grillmistrz", sets: [{ logo_asset_id: "s1", palette: { primary: "#000" } }] };
  expect(brandChangeSpec({ kind: "palette", index: 0 }, sets)).toBeNull();
  expect(brandChangeSpec({ kind: "logo", asset_id: "old" }, sets)).toBeNull();
  expect(brandChangeSpec({ kind: "palettes" }, sets)!.keeps).toContain("Nazwa „Grillmistrz” zostaje");
  expect(brandChangeSpec({ kind: "name", name: "Termia" }, sets)!.title).toBe("Zmienić nazwę na „Termia”?");
  expect(brandChangeSpec({ kind: "names" }, sets)!.keeps).toContain("nazwę zmienisz dopiero wyborem");
  // Nowa nazwa z nowymi zestawami: jedno zlecenie — okno mówi nazwę, co powstanie, co zostaje, czas i zakres.
  const named = brandChangeSpec({ kind: "palettes", name: "Termia" }, { ...sets, approval: { status: "approved" } })!;
  expect(named.title).toBe("Wygenerować markę „Termia” z nowymi kolorami?");
  expect(named.creates).toContain("Nazwa „Termia” i 3 nowe zestawy");
  expect(named.keeps).toContain("Obecna wersja „Grillmistrz” w historii");expect(named.keeps).toContain("Nową propozycję zobaczysz w panelu do zatwierdzenia");
  expect(named.time).toBe("zwykle 5–10 min");expect(named.scope).toContain("wszystkie kraje");expect(named.ok).toBe("Generuj markę „Termia”");
  const legacy = { name: "Kot", logo_asset_id: "l1", palette_options: [{ nazwa: "Morze", palette: { primary: "#00f" } }] };
  expect(brandChangeSpec({ kind: "palette", index: 0 }, legacy)!.title).toBe("Przemalować logo na paletę „Morze”?");
});

it("marka w widoku: chip nazwy nie zleca nic, a nowe logo i kolory zleca jedna akcja panelu zmiany", async () => {
  const onChange = vi.fn();
  const result = { brand_flow: "research_v2", brand_scope: "visual_v1", name: "Świdrek", name_options: ["Wiertuś"], palette: { primary: "#244B5A" }, approval: { status: "pending" }, logo_candidates: [] };
  await act(async () => root.render(<BrandView result={result} assets={new Map()} active={false} busy={false} onChange={onChange} />));
  await act(async () => { host.querySelectorAll<HTMLButtonElement>(".brand-chip")[1].click(); });
  expect(onChange).not.toHaveBeenCalled();
  expect(host.querySelector(".pane-side .brand-studio .brand-go")!.textContent).toBe("Generuj markę „Wiertuś”");
});

it("błąd dostępu środowiska wykonawczego do maszyny Instagrama to konkretna blokada, nie ogólny błąd", () => {
  const issue = explainIssue("Środowisko wykonawcze HTTP 403 forbidden: Caller ai-dropshipping may not use worker worker-1");
  expect(issue.title).toBe("Brak dostępu do maszyny z zalogowanym Instagramem");
  expect(issue.description).toContain("worker-1");expect(issue.description).toContain("nic nie zapłacono");
  expect(explainIssue("Instagram w Chrome maszyny worker-1 wymaga zalogowania — pliki rolek nie zostały pobrane. Zaloguj konto @konto.testowe w środowisku wykonawczym. Szukania nie uruchomiono.").title).toBe("Instagram wymaga zalogowania");
});

// Produkt jak „domek dla kota”: profil ze screena, stare szukanie bez logowania, 5 linków, 0 plików.
const princess = { id: "p1", name: "domek dla kota", brand_name: null, landing_page: "", evidence: { manual: true, brand: { id: null, name: null, query: null }, instagram_source: { handle: "cosynaps.example", profile_url: "https://www.instagram.com/cosynaps.example/", source: "screenshot" } } };
const links = (n: number, file = false) => ({ ads: [], internet: { items: Array.from({ length: n }, (_, i) => ({ url: `https://www.instagram.com/cosynaps.example/reel/R${i}/`, title: "Cosy bed reel", platform: "instagram", media_asset_ids: [], media_file: file && i === 0 ? "internet-media/r0.mp4" : null, metrics: {} })),
  limitations: ["Nie pobrano oryginalnych plików rolek: publiczny Instagram wymagał logowania i nie udostępnił bezpośredniego pobrania."] }, summary: "Zapisano 0 materiałów z plikami i 5 linków bez pliku.", missing_requirements: ["Brak ads."] });
async function mountAds(result: any, stageExtra: any = {}) {
  const posts: { url: string; body: any }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") { posts.push({ url, body: JSON.parse(String(init.body)) }); return Response.json({ id: "new", created: true }, { status: 202 }); }
    if (url.includes("/api/sessions/")) return Response.json({ session: { id: "ads1", stage: "ads", status: "partial", result, can_resume: true, created_at: "2026-10-27" }, calls: [], assets: [] });
    return Response.json({ product: { ...princess, ad: princess.evidence }, stages: [{ key: "ads", status: "partial", session_id: "ads1", result, saved_internet_session_id: "ads1", saved_internet_can_receive: true, auto_recovery: { klasa: "permanent", komunikat: "Pobieranie ponowiłem automatycznie — dalej brakuje: Brak ads.. Sprawdź i zdecyduj." }, ...stageExtra },
      { key: "store", status: "completed", session_id: "st1", result: { source_mode: "manual_v1", assets: [] } }], sessions: [], assets: [] });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="ads" onBack={() => {}} />); await flush(); });
  await act(flush);
  return posts;
}
const buttons = (label: string) => [...host.querySelectorAll("button")].filter(b => b.textContent?.trim() === label);

it("same linki bez plików: jedna notka z przyczyną i jedną akcją „Szukaj ponownie”, bez „Odbierz pobrane pliki” i bez pustej ramki", async () => {
  const posts = await mountAds(links(5));
  const notes = [...host.querySelectorAll(".pane-side .status-note")];
  expect(notes).toHaveLength(1);
  expect(notes[0].textContent).toContain("5 linków, 0 pobranych plików");
  expect(notes[0].textContent).toContain("nie miało zalogowanego Instagrama");
  expect(host.textContent).not.toContain("Odbierz pobrane pliki");
  expect(host.textContent).not.toContain("Ten etap nie jest jeszcze kompletny");
  expect(host.textContent).not.toContain("Brak reklam do kopii");
  expect(host.querySelector(".stage-summary")).toBeNull();
  expect(host.querySelector(".pane-main .visual-empty")).toBeNull();
  expect(buttons("Wznów z zapisanych danych")).toHaveLength(0);
  // Akcja z potwierdzeniem: anulowanie — zero zleceń; zgoda — dokładnie jedno zlecenie szukania konkurencji.
  const action = buttons("Szukaj ponownie");
  expect(action).toHaveLength(1);
  await act(async () => { action[0].click(); await flush(); });
  expect(dialog()!.querySelector(".app-confirm-title")!.textContent).toBe("Szukać konkurencji ponownie?");
  expect(dialog()!.textContent).toContain("zalogowanym Chrome");expect(dialog()!.textContent).toContain("zwykle 10–20 min");
  await answer(false);
  expect(posts).toHaveLength(0);
  await act(async () => { action[0].click(); await flush(); });
  await answer(true);
  expect(posts.map(p => p.url)).toEqual(["/api/products/p1/stages/ads/start"]);
  expect(posts[0].body).toMatchObject({ ads_gethookd: true, ads_internet: true, request_id: expect.any(String) });
});

it("„Odbierz pobrane pliki” tylko przy prawdziwym eksporcie pliku do odbioru", async () => {
  await mountAds(links(2, true));
  expect(buttons("Odbierz pobrane pliki")).toHaveLength(1);
});

it.each([
  { expected: 2, error: null, uncertain: false },
  { expected: 1, error: 'Nie udało się odebrać drugiego pliku', uncertain: false },
  { expected: 1, error: null, uncertain: true },
])('ocena gotowej kopii nie maskuje pozostałych problemów etapu: %j', async ({ expected, error, uncertain }) => {
  const result = { creative_flow: 'copy_v1', creatives: [{ source_ad_id: 'ad1', asset_id: 'v1', media_type: 'video', review: { awaiting_listen: true, publication_ready: false, issues: [] } }], missing_requirements: ['Brakuje kopii albo odbioru operacji.'] };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const url = String(input);
    if (url.includes('/api/sessions/')) return Response.json({ session: { id: 'c1', stage: 'creatives', status: 'partial', result, can_resume: true, error, input: { options: { adCount: expected } } }, calls: uncertain ? [{ paid: true, status: 'reserved', tool: 'stage_agent' }] : [], assets: [] });
    if (url.endsWith('/copy-favorites')) return Response.json({ asset_ids: [] });
    if (url.endsWith('/colors')) return Response.json({ colors: [] });
    return Response.json({ product: { id: 'p1', name: 'Produkt' }, stages: [{ key: 'creatives', status: 'partial', session_id: 'c1', result }], sessions: [], assets: [{ id: 'v1', mime_type: 'video/mp4', kind: 'generated', session_id: 'c1' }] });
  });
  await act(async () => { root.render(<ProductWorkspace id='p1' initialTab='creatives' onBack={() => {}} />); await flush(); });
  expect(host.querySelector('.stage-head')!.textContent).not.toContain('Do oceny');
  if (!uncertain) expect(buttons('Wznów z zapisanych danych')).toHaveLength(1);
});

it("wylogowany Instagram z agenta to konkretna blokada z przyczyną", async () => {
  await mountAds({ ...links(1), instagram_blocked: { blocker: "login_required", message: "Instagram w Chrome maszyny worker-1 wymaga zalogowania — pliki rolek nie zostały pobrane. Zaloguj konto @konto.testowe w środowisku wykonawczym, sprawdź logowanie w „Szukaj z AI” i wybierz „Szukaj ponownie”." } });
  const note = host.querySelector(".pane-side .status-note")!;
  expect(note.querySelector(".status-note-title, strong, h3")?.textContent ?? note.textContent).toContain("Instagram wymaga zalogowania");
  expect(note.textContent).toContain("@konto.testowe");
});

// Kraje: kopie konkurencji powstają dla każdego zaznaczonego kraju — okno mówi, dla których i że koszt × 2.
it("kopie konkurencji dla dwóch krajów: okno pokazuje kraje i mnożnik kosztu, zgoda wysyła jedno zlecenie", async () => {
  const profile = (id: string, kraj: string) => ({ id, version: 1, country: id.slice(3), content_locale: id, language: id.slice(0, 2), currency: "EUR", path: id.toLowerCase(), pl: { kraj, w_kraju: "", jezyk: "", po: "" } });
  const posts: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/markets") return Response.json({ profiles: [profile("pl-PL", "Polska"), profile("de-DE", "Niemcy")], setting: { market_id: "pl-PL", market_ids: ["pl-PL", "de-DE"], revision: 3 } });
    if (init?.method === "POST") { posts.push(url); return Response.json({ id: "c1", created: true }, { status: 202 }); }
    if (url.includes("/api/sessions/")) return Response.json({ session: { id: "x", stage: "creatives", status: "idle" }, calls: [], assets: [] });
    return Response.json({ product: { id: "p1", name: "Rękawica", brand_name: "Src", landing_page: "https://shop.example/p" }, stages: [
      { key: "supplier", status: "completed", result: { selected_product: { ready: true } } }, { key: "research", status: "completed", result: { documents: {} } },
      { key: "brand", status: "completed", session_id: "b1", result: { brand_flow: "research_v2", name: "Ogrzewka", approval: { status: "approved" } } },
      { key: "ads", status: "completed", session_id: "ads1", result: { ads: [{ id: "1", media_asset_ids: ["a1"], media_type: "image" }] } }], sessions: [], assets: [{ id: "a1", session_id: "ads1", kind: "source", mime_type: "image/png", url: "/api/assets/a1", size_bytes: 50000 }] });
  });
  await loadMarkets();
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="creatives" onBack={() => {}} />); await flush(); });
  // Bez zaznaczonych reklam kopia nie rusza; zaznaczenie reklamy włącza „Skopiuj wybrane”.
  const start = () => [...host.querySelectorAll("button")].find(b => b.textContent?.startsWith("Skopiuj wybrane"))!;
  expect(start().disabled).toBe(true);
  await act(async () => { host.querySelector<HTMLInputElement>('input[aria-label="Skopiuj reklamę 1"]')!.click(); await flush(); });
  expect(start().textContent).toBe("Skopiuj wybrane (1) · 2 kraje");
  await act(async () => { start().click(); await flush(); });
  const text = dialog()!.textContent!;
  expect(text).toContain("Skopiować wybraną reklamę konkurencji?");
  expect(text).toContain("2 kraje");expect(text).toContain("Niemcy");expect(text).toContain("koszt × 2");
  await answer(true);
  expect(posts.filter(u => u.endsWith("/stages/creatives/start"))).toHaveLength(1);
});
