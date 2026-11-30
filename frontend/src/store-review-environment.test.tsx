// @vitest-environment happy-dom
// Niezależnie od tego, co się dzieje, status ma być jasny: gdy coś czeka, panel mówi, że czeka, bez udziału człowieka. Odbiór czekający na sprawną przeglądarkę środowiska to stan systemu z godziną ponowienia (lista sklepów, panel sklepu,
// linia stanu produktu) — nie „Czeka na Ciebie”. Sklep zatrzymany po takim odbiorze albo na limicie odbiorów wznawia sam nowy odbiór.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StoreTemplatePicker } from "./components/store-template-picker";
import { StoreSalePanel } from "./components/store-launch-panel";
import { nextStepOf } from "./components/next-step";
import { productStatus } from "./components/common";
import { trackOf } from "./lib/pipeline";
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
const WAIT = "Odbiór czeka na sprawną przeglądarkę środowiska · ponowienie o 16:40";
const templates = [{ id: "vitrina", name: "vitrina", poster_url: "/vitrina.jpg", source_url: "https://vitrina.example/", embed_url: "https://shops.example.com/szablony/vitrina/", description: "Produkt", missing: [], coverage: "Scroll", version: "1" }];
const shop = "https://jasnik.example/__review/" + "d".repeat(64) + "/";
let host: HTMLDivElement, root: Root;
beforeEach(() => { (window as any).happyDOM.settings.disableIframePageLoading = true; host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });

const stage = (key: string, status: string, result?: any) => ({ key, status, result, session_id: `${key}-s` });
const ours = [stage("supplier", "completed", { selected_product: { ready: true } }), stage("research", "completed"), stage("brand", "completed", { approval: { status: "approved" } }), stage("own", "completed")];
const product = (extra: Record<string, unknown>) => ({ id: "p1", name: "Jasnik", family: "", brand_name: "Jasnik", landing_page: "", share_url: "", created_at: "2026-10-21T10:00:00Z", stages: ours, ...extra }) as any;

it("lista produktów: sklep czekający na środowisko to praca w toku z powodem i godziną, nie krok dla Ciebie", () => {
  const waiting = product({ store_status: "reviewing", store_sale_stage: "sale", store_build_mode: "full", store_operator_wait: null, store_system_wait: WAIT });
  expect(nextStepOf(waiting)).toBeNull();
  expect(trackOf(waiting).find(b => b.key === "page")).toMatchObject({ state: "running", note: "2/3 sprzedaż: odbiór czeka na sprawną przeglądarkę środowiska · ponowienie o 16:40" });
  expect(productStatus(waiting)).toMatchObject({ key: "working", label: "Nasz sklep · 2/3 sprzedaż: odbiór czeka na sprawną przeglądarkę środowiska · ponowienie o 16:40" });
  // Decyzja operatora (cena) zostaje „Czeka na Ciebie”.
  expect(productStatus(product({ store_status: "queued", store_sale_stage: "setup", store_build_mode: "full", store_operator_wait: "price" })).key).toBe("you");
});

it("panel sklepu: stan „Czeka na środowisko” z godziną, bez decyzji; kroki sprzedaży — odbiór czeka, nie „do poprawy”", async () => {
  const build = { id: "d1000014-0000-4000-a000-000000000014", status: "reviewing", build_mode: "full", sale_stage: "sale", template_id: "vitrina", candidate_url: shop, candidate_hash: "d".repeat(64), created_at: "2026-10-21T11:26:17Z",
    execution_state: "queued", step_kind: "review", error: WAIT, display_status: WAIT, system_wait: WAIT, operator_wait: null, work_in_progress: true, can_edit: false };
  const sale = { launch: { state: "ready", domain: "jasnik.example", contact_email: "kontakt@jasnik.example" }, quotes: [], merchant: { name: "Example Sp. z o.o." }, merchant_missing: [], sale_stage: "sale", design: { ready: true },
    status: "reviewing", operator_wait: null, wait_text: null, system_wait: WAIT, offer: null, purchase: null, receipt: null,
    review: { passed: false, environment_blocked: true, checks: [{ name: "sandbox_payment", passed: false }] }, can_publish: false, live_url: null };
  const call = vi.fn(async (body: any) => body.action === "catalog" ? { templates } : body.action === "list" ? { drafts: [], builds: [build] } : body.action === "launch_status" ? sale : body.action === "versions" ? { versions: [], publishable: [] } : {});
  await act(async () => { root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Jasnik" }]} initialProductId="p1" />); await flush(); await flush(); });
  const side = host.querySelector(".pane-side")!;
  expect(side.querySelector(".sts-state")!.textContent).toBe("Czeka na środowisko");
  const note = side.querySelector(".sts-progress")!;
  expect(note.getAttribute("data-tone")).toBe("info");
  expect(note.querySelector(".status-note-title")!.textContent).toBe(WAIT);
  expect(note.textContent).toContain("ruszy sam, nic nie musisz robić");
  expect(side.textContent).not.toContain("Czeka na Ciebie");
  expect([...side.querySelectorAll("button")].some(b => b.textContent?.includes("Wznów odbiór"))).toBe(false);
  const review = [...side.querySelectorAll(".sts-step")].find(li => li.querySelector("strong")?.textContent === "Odbiór")!;
  expect(review.getAttribute("data-state")).toBe("wait");
  expect(review.textContent).toContain("czeka na sprawne środowisko");
  expect(review.textContent).not.toContain("Do poprawy");
  // Ten sam tekst oczekiwania był na ekranie dwa razy (notka postępu i notka nad krokami sprzedaży),
  // a w kroku „Odbiór” trzeci raz. Tekst z godziną jest raz; krok „Odbiór” wyjaśnia, co się stanie.
  expect(side.textContent!.split(WAIT).length - 1).toBe(1);
  expect(review.textContent).toContain("ruszy sam");
});

it("panel sprzedaży: bez drugiej notki oczekiwania; krok „Odbiór” czeka i wyjaśnia, co się stanie", async () => {
  const sale = { launch: { state: "ready", domain: "jasnik.example", contact_email: "kontakt@jasnik.example" }, quotes: [], merchant: { name: "Example" }, merchant_missing: [], sale_stage: "sale", design: { ready: true },
    status: "reviewing", operator_wait: null, wait_text: null, system_wait: WAIT, offer: null, purchase: null, receipt: null, review: null, can_publish: false, live_url: null };
  const call = vi.fn(async () => sale);
  await act(async () => { root.render(<StoreSalePanel call={call} buildId="b1" productId="p1" onPublish={async () => false} />); await flush(); });
  expect(host.textContent).not.toContain(WAIT);
  const review = [...host.querySelectorAll(".sts-step")].find(li => li.querySelector("strong")?.textContent === "Odbiór")!;
  expect(review.getAttribute("data-state")).toBe("wait");
  expect(review.textContent).toContain("Opus niczego nie poprawia");
});

it("sklep na limicie odbiorów po awarii środowiska: notka bez winy strony i „Wznów odbiór” samym nowym odbiorem", async () => {
  let build: any = { id: "d1000014-0000-4000-a000-000000000014", status: "blocked", build_mode: "full", sale_stage: "sale", template_id: "vitrina", candidate_url: shop, candidate_hash: "d".repeat(64), created_at: "2026-10-21T11:26:17Z",
    execution_state: "processed", error: "Sklep wymaga dalszych poprawek po trzech odbiorach", blocker: { kind: "review", checks: ["sandbox_payment", "order_webhook"], environment: true }, can_resume_review: true, can_repeat_review: true, can_edit: true };
  const call = vi.fn(async (body: any) => {
    if (body.action === "catalog") return { templates };
    if (body.action === "list") return { drafts: [], builds: [build] };
    if (body.action === "resume_review") { build = { ...build, status: "reviewing", error: null, blocker: null, can_resume_review: false, can_repeat_review: false, work_in_progress: true }; return { build }; }
    return {};
  });
  await act(async () => { root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Jasnik" }]} initialProductId="p1" />); await flush(); await flush(); });
  const side = host.querySelector(".pane-side")!;
  expect(side.textContent).toContain("bez poprawek Opusa");
  expect(host.querySelector(".sts-banner .status-note-title")!.textContent).toBe("Odbiór przerwała awaria środowiska odbioru");
  const resume = [...side.querySelectorAll("button")].find(b => b.textContent?.includes("Wznów odbiór"))!;
  await act(async () => { resume.click(); await flush(); });
  expect(call.mock.calls.find(([b]) => b.action === "resume_review")?.[0]).toEqual({ action: "resume_review", build_id: build.id, product_id: "p1" });
  expect(call.mock.calls.some(([b]) => ["edit", "save", "launch", "confirm_delivery"].includes(b.action))).toBe(false);
  expect(host.textContent).toContain("Wznowiono odbiór tego samego sklepu.");
});

// Poprawka zatrzymana z „wyczerpało automatyczne wznowienia”: baner mówi,
// który limit i gdzie zajrzeć, a jedno „Wznów” kontynuuje tę samą sesję (resume_build); błąd danych ma powód bez przycisku.
it("sklep zatrzymany przez środowisko: kategoria i konkret w banerze, „Wznów” kontynuuje tę samą sesję", async () => {
  const error = "Limity AI wyczerpane (bramka modeli, HTTP 429) — 8 automatycznych kontynuacji bez skutku. Sprawdź limity kont modelu w bramce modeli albo poczekaj na ich odnowienie. „Wznów” kontynuuje tę samą sesję.";
  const stop = { title: "Limity AI wyczerpane", detail: "bramka modeli, HTTP 429", hint: "Sprawdź limity kont modelu w bramce modeli albo poczekaj na ich odnowienie.", kind: "renewable" };
  const blocked = { id: "d1000014-0000-4000-a000-000000000014", status: "blocked", build_mode: "full", sale_stage: "sale", template_id: "vitrina", candidate_url: shop, candidate_hash: "d".repeat(64), created_at: "2026-10-21T11:26:17Z",
    execution_state: "failed", step_kind: "repair", error, display_status: "Budowa wymaga uzupełnienia", system_wait: null, operator_wait: null, work_in_progress: false, can_edit: true,
    can_resume_build: true, stop_reason: stop, last_edit: { id: "e1", status: "failed", error } };
  let current: any = blocked;
  const call = vi.fn(async (body: any) => {
    if (body.action === "resume_build") { current = { ...blocked, status: "repairing", error: null, can_resume_build: false, stop_reason: null, work_in_progress: true, last_edit: { id: "e1", status: "in_progress", error: null } }; return { build: current }; }
    return body.action === "catalog" ? { templates } : body.action === "list" ? { drafts: [], builds: [current] } : body.action === "launch_status" ? { launch: null, quotes: [], merchant: null, merchant_missing: [], sale_stage: "sale", status: current.status } : body.action === "versions" ? { versions: [], publishable: [] } : {};
  });
  await act(async () => { root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Chmurka" }]} initialProductId="p1" />); await flush(); await flush(); });
  const banner = host.querySelector(".sts-banner")!;
  expect(banner.querySelector(".status-note-title")!.textContent).toBe("Limity AI wyczerpane");
  expect(banner.querySelector(".status-note-text")!.textContent).toBe("bramka modeli, HTTP 429");
  expect(banner.querySelector(".status-note-details")!.textContent).toContain("Sprawdź limity kont modelu w bramce modeli");
  const resume = [...banner.querySelectorAll("button")].find(b => b.textContent === "Wznów")!;
  await act(async () => { resume.click(); await flush(); });
  expect(call).toHaveBeenCalledWith(expect.objectContaining({ action: "resume_build", build_id: blocked.id, product_id: "p1" }));
  expect(call.mock.calls.filter(([b]: any) => b.action === "launch")).toHaveLength(0);
  expect(host.querySelector(".sts-banner .status-note-title")?.textContent).not.toBe("Limity AI wyczerpane");
  // Błąd danych: powód tak, przycisku nie.
  current = { ...blocked, can_resume_build: false, stop_reason: { title: "Rozmowa agenta przekroczyła limit kontekstu", detail: "", hint: "Kontynuacja w tej sesji nic nie da — potrzebna nowa sesja (poprawka w panelu).", kind: "data" } };
  await act(async () => { root.unmount(); root = createRoot(host); root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Chmurka" }]} initialProductId="p1" />); await flush(); await flush(); });
  const data = host.querySelector(".sts-banner")!;
  expect(data.querySelector(".status-note-title")!.textContent).toBe("Rozmowa agenta przekroczyła limit kontekstu");
  expect([...data.querySelectorAll("button")].some(b => b.textContent === "Wznów")).toBe(false);
});
