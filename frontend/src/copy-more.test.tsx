// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CopyCreatives } from "./components/copy-creatives";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

// „Więcej wersji” przy kopii reklamy konkurencji.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement; let root: Root;
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); sessionStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });
// Okno kopii renderuje się nad panelem, w document.body.
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const inDialog = (text: string) => [...(dialog()?.querySelectorAll("button") ?? [])].find(b => b.textContent === text)!;
const open = async (card: Element, label: string) => { await act(async () => { [...card.querySelectorAll("button")].find(b => b.textContent === label)!.click(); }); };
const result = { creatives: [
  { source_ad_id: 900000104, format: "1:1", asset_id: "a1", source_image_asset_id: "s1", review: { publication_ready: true }, angle: "Kompaktowy bubbler" },
  { source_ad_id: 555, media_type: "video", asset_id: "v1", source_video_asset_id: "sv1", review: {} },
] };

it("przy kopii obrazu można zamówić kilka wersji — idą jako wzór do „Własnych”; przy filmie tej opcji nie ma", async () => {
  const started = vi.fn();
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ id: "o1", created: true }, { status: 202 }));
  await act(async () => { root.render(<CopyCreatives result={result} running={false} productId="p1" onMoreStarted={started} />); });
  // Kafelek ma tylko nazwane akcje; nowe wersje i analiza w oknie kopii, nie pod galerią.
  expect([...container.querySelectorAll("button")].some(b => b.textContent === "Więcej wersji")).toBe(false);
  await open(container.querySelector('[aria-label="Kopia reklamy 555"]')!, "Wzór reklamy");
  expect(dialog()?.textContent).not.toContain("Więcej wersji w „Własnych”");
  await act(async () => { dialog()!.querySelector<HTMLButtonElement>('[aria-label="Zamknij"]')!.click(); });
  await open(container.querySelector('[aria-label="Kopia reklamy 900000104"]')!, "Wzór reklamy");
  await act(async () => { const el = dialog()!.querySelector<HTMLSelectElement>('[aria-label="Ile wersji reklamy 900000104"]')!; el.value = "4"; el.dispatchEvent(new Event("change", { bubbles: true })); });
  const btn = [...dialog()!.querySelectorAll("button")].find(b => b.textContent?.includes("Zrób 4 wersje"))!;
  await act(async () => { btn.click(); await new Promise(r => setTimeout(r, 0)); });
  const [url, init] = transport.mock.calls.find(([u]) => String(u).endsWith("/stages/own/start"))!;
  expect(url).toBe("/api/products/p1/stages/own/start");
  expect(JSON.parse(String((init as RequestInit).body)).own).toEqual({ job: "concepts", source: "pattern", pattern_ad_ids: ["900000104"], count: 4, aspect: "1:1", medium: "obraz", render: true, inspire: false });
  expect(started).toHaveBeenCalled();
});

// Serduszko „ulubiona” przy kopii — kampania zaznacza ulubione na start.
it("kopia konkurencji: serduszko pokazuje zapisane ulubione i zapisuje zmianę po pliku kopii", async () => {
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => String(input).endsWith("/copy-favorites") ? Response.json({ asset_ids: ["a1"] }) : Response.json({ ok: true }));
  await act(async () => { root.render(<CopyCreatives result={result} running={false} productId="p1" />); await new Promise(r => setTimeout(r, 0)); });
  const heart = container.querySelector<HTMLButtonElement>('[aria-label="Usuń z ulubionych: kopia reklamy 900000104"]')!;
  expect(heart.getAttribute("aria-pressed")).toBe("true");
  await act(async () => { heart.click(); await new Promise(r => setTimeout(r, 0)); });
  const post = transport.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST")!;
  expect(post[0]).toBe("/api/products/p1/own/copy-favorites");
  expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ asset_id: "a1", value: false });
  expect(container.querySelector('[aria-label="Dodaj do ulubionych: kopia reklamy 900000104"]')!.getAttribute("aria-pressed")).toBe("false");
});

// Ocena człowieka (zamiast długiego „Obejrzałem i odsłuchałem — przyjmij mimo uwag” — „Oceń” prowadzi do krótkiej oceny): film bez uwag przyjmuje się po odsłuchu, z uwagami — mimo uwag, które zostają przy kopii.
it("film kopii do oceny: „Oceń” otwiera ocenę, „Przyjmij film” zapisuje odsłuch po pliku", async () => {
  const listening = { creatives: [
    { source_ad_id: 900000101, media_type: "video", asset_id: "v2", source_video_asset_id: "sv2", review: { publication_ready: false, awaiting_listen: true, issues: [] } },
    { source_ad_id: 777, media_type: "video", asset_id: "v3", source_video_asset_id: "sv3", review: { publication_ready: false, awaiting_listen: true, issues: ["Logo konkurencji w 15 s."] } },
  ] };
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => String(input).endsWith("/copy-favorites") ? Response.json({ asset_ids: [] }) : Response.json({ ok: true }));
  await act(async () => { root.render(<CopyCreatives result={listening} running={false} productId="p1" />); await new Promise(r => setTimeout(r, 0)); });
  const card = (id: number) => container.querySelector(`[aria-label="Kopia reklamy ${id}"]`)!;
  expect([card(900000101), card(777)].map(c => c.querySelector(".own-badge")?.textContent)).toEqual(["Do oceny", "Do oceny"]);
  // Bez długich przycisków przyjęcia na kafelku; uwagi dopiero w ocenie.
  expect(container.textContent).not.toContain("Obejrzałem");
  expect(card(777).textContent).not.toContain("Logo konkurencji w 15 s.");
  await open(card(900000101), "Oceń");
  expect(dialog()?.querySelector(".app-dialog-foot")?.textContent).toContain("Przyjmij film");
  await act(async () => { inDialog("Przyjmij film").click(); await new Promise(r => setTimeout(r, 0)); });
  const post = transport.mock.calls.find(([u]) => String(u).endsWith("/own/copy-listened"))!;
  expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ asset_id: "v2" });
  expect(card(900000101).querySelector(".own-badge")).toBeNull();
  expect(dialog()).toBeNull();
  expect(container.textContent).toContain("1 gotowe · 1 do oceny");
});

it("kopia z uwagami: przyjęcie mimo uwag wysyła despite_issues i zostawia uwagi przy kopii", async () => {
  const flagged = { creatives: [
    { source_ad_id: 777, media_type: "video", asset_id: "v3", source_video_asset_id: "sv3", review: { publication_ready: false, awaiting_listen: true, issues: ["Logo konkurencji w 15 s."] } },
    { source_ad_id: 888, media_type: "image", asset_id: "i4", source_image_asset_id: "si4", review: { publication_ready: true, accepted_despite_issues: true, issues: ["Cień przy dłoni."] } },
  ] };
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => String(input).endsWith("/copy-favorites") ? Response.json({ asset_ids: [] }) : Response.json({ ok: true }));
  await act(async () => { root.render(<CopyCreatives result={flagged} running={false} productId="p1" />); await new Promise(r => setTimeout(r, 0)); });
  const card = (id: number) => container.querySelector(`[aria-label="Kopia reklamy ${id}"]`)!;
  expect(card(888).querySelector(".copy-despite summary")?.textContent).toBe("Przyjęta mimo uwag (1)");
  expect(card(888).textContent).toContain("Cień przy dłoni.");
  expect([...card(888).querySelectorAll("button")].some(b => b.textContent === "Oceń")).toBe(false);
  await open(card(777), "Oceń");
  expect(dialog()?.querySelector('[aria-label="Uwagi AI"]')?.textContent).toContain("Logo konkurencji w 15 s.");
  expect([...dialog()!.querySelectorAll("button")].some(b => b.textContent === "Przyjmij film")).toBe(false);
  await act(async () => { inDialog("Przyjmij mimo uwag").click(); await new Promise(r => setTimeout(r, 0)); });
  const post = transport.mock.calls.find(([u]) => String(u).endsWith("/own/copy-listened"))!;
  expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ asset_id: "v3", despite_issues: true });
  expect(card(777).querySelector(".copy-despite summary")?.textContent).toBe("Przyjęta mimo uwag (1)");
  expect(card(777).textContent).toContain("Logo konkurencji w 15 s.");
});

it("pokazuje wygenerowany, ale nieprzypięty film i pozwala dodać go do kreacji bez nowej generacji", async () => {
  const refreshed = vi.fn();
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => String(input).endsWith("/copy-favorites") ? Response.json({ asset_ids: [] }) : Response.json({ ok: true }));
  const recovered = [{
    recovered: true,
    source_ad_id: "internet-500",
    asset_id: "film-mp4",
    source_video_asset_id: "source-mp4",
    media_type: "video",
    review: { publication_ready: false, awaiting_listen: true, issues: ["Brak pełnego odbioru automatycznego."] },
  }];
  await act(async () => { root.render(<CopyCreatives result={null} recovered={recovered} running={false} productId="p1" onRecovered={refreshed} />); await new Promise(r => setTimeout(r, 0)); });
  const card = container.querySelector('[aria-label="Kopia reklamy internet-500"]')!;
  expect(card.querySelector(".own-badge")?.textContent).toBe("Do dodania");
  const button = [...card.querySelectorAll("button")].find(b => b.textContent?.includes("Dodaj do kreacji"))!;
  await act(async () => { button.click(); await new Promise(r => setTimeout(r, 0)); });
  const post = transport.mock.calls.find(([u]) => String(u).endsWith("/creatives/recover"))!;
  expect(post[0]).toBe("/api/products/p1/creatives/recover");
  expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ asset_id: "film-mp4" });
  expect(refreshed).toHaveBeenCalled();
});

it("pokazuje kartę filmu od razu w trakcie, a po uploadzie tę samą kartę z naszym MP4 (nie filmem konkurencji)", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => String(input).endsWith("/copy-favorites") ? Response.json({ asset_ids: [] }) : Response.json({ ok: true }));
  const progress = [{ copy_job_id: "job-loading", source_ad_id: "ad-loading", source_asset_id: "source-loading", status: "producing", loading: true, output_asset_id: null,
    item: { copy_job_id: "job-loading", source_ad_id: "ad-loading", source_video_asset_id: "source-loading", media_type: "video", loading: true } }];
  await act(async () => { root.render(<CopyCreatives result={null} progress={progress} running productId="p1" />); await new Promise(r => setTimeout(r, 0)); });
  const card = container.querySelector('[aria-label="Kopia reklamy ad-loading"]')!;
  // Stan pracy raz: w miejscu kreacji, bez plakietki powtarzającej to samo.
  expect(card.querySelector('[role="status"]')?.textContent).toBe("Powstaje film");
  expect(card.querySelector(".own-badge")).toBeNull();
  expect(card.textContent).not.toContain("Dodaj do kreacji");
  // W trakcie nie ma pliku kopii — kafelek nie podstawia filmu konkurencji.
  expect(card.querySelector('img[src*="source-loading"]')).toBeNull();

  const uploaded = [{ copy_job_id: "job-loading", source_ad_id: "ad-loading", source_asset_id: "source-loading", status: "producing", loading: false, output_asset_id: "asset-uploaded",
    item: { copy_job_id: "job-loading", source_ad_id: "ad-loading", source_video_asset_id: "source-loading", media_type: "video", asset_id: "asset-uploaded", recovered: true, loading: false, review: { publication_ready: false, awaiting_listen: true, issues: [] } } }];
  await act(async () => { root.render(<CopyCreatives result={null} progress={uploaded} running productId="p1" />); await new Promise(r => setTimeout(r, 0)); });
  const sameCard = container.querySelector('[aria-label="Kopia reklamy ad-loading"]')!;
  // Filmy jak w galerii Własnych: najpierw plakat, odtwarzacz z plikiem dopiero po „Odtwórz”.
  expect(sameCard.querySelectorAll("video")).toHaveLength(0);
  expect(sameCard.querySelector(".copy-tile-media .media-frame img")?.getAttribute("src")).toContain("asset-uploaded");
  await act(async () => { sameCard.querySelector<HTMLButtonElement>('button[aria-label="Odtwórz nasz film ad-loading"]')!.click(); });
  expect(sameCard.querySelector("video")?.getAttribute("src")).toContain("asset-uploaded");
  expect(sameCard.textContent).toContain("Dodaj do kreacji");
});

it("scala starsze próby tego samego filmu do jednej karty i wybiera MP4", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => String(input).endsWith("/copy-favorites") ? Response.json({ asset_ids: [] }) : Response.json({ ok: true }));
  const progress = [
    { copy_job_id: "old", source_ad_id: "same-ad", source_asset_id: "source", status: "blocked", loading: true, output_asset_id: null, item: { copy_job_id: "old", source_ad_id: "same-ad", source_video_asset_id: "source", media_type: "video", loading: true } },
    { copy_job_id: "new", source_ad_id: "same-ad", source_asset_id: "source", status: "producing", loading: false, output_asset_id: "asset", item: { copy_job_id: "new", source_ad_id: "same-ad", source_video_asset_id: "source", media_type: "video", asset_id: "asset", recovered: true, review: { awaiting_listen: true, issues: [] } } },
  ];
  await act(async () => { root.render(<CopyCreatives result={null} progress={progress} running productId="p1" />); await new Promise(r => setTimeout(r, 0)); });
  expect(container.querySelectorAll('[aria-label="Kopia reklamy same-ad"]')).toHaveLength(1);
  expect([...container.querySelectorAll('[aria-label="Kopia reklamy same-ad"] .media-frame img')].at(-1)?.getAttribute("src")).toContain("asset");
});

// Zlecenie filmu zablokowane przy sesji partial nie może pokazywać „Powstaje film…” z kręciołkiem i plakietką.
it("zlecenie bez pliku, które już nie pracuje, to „Film wstrzymany” — nie udaje produkcji; powód w oknie, Esc zamyka i oddaje fokus", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => String(input).endsWith("/copy-favorites") ? Response.json({ asset_ids: [] }) : Response.json({ ok: true }));
  const blocker = "Generacja zablokowana przez stan sesji queued. MP4 i miks nie powstały.";
  // Starsza odpowiedź serwera (loading: true przy zleceniu blocked i sesji partial) też daje stan wstrzymany.
  const progress = [{ copy_job_id: "job-1", source_ad_id: "900000107", source_asset_id: "src", status: "blocked", blocker, loading: true, output_asset_id: null, session: { status: "partial", message: "" },
    item: { copy_job_id: "job-1", source_ad_id: "900000107", source_video_asset_id: "src", media_type: "video", format: "9:16", loading: true, asset_id: null } }];
  await act(async () => { root.render(<CopyCreatives result={{ creatives: [] }} progress={progress} running={false} productId="p1" />); await new Promise(r => setTimeout(r, 0)); });
  const card = container.querySelector('[aria-label="Kopia reklamy 900000107"]')!;
  expect(card.getAttribute("data-state")).toBe("stopped");
  expect(card.querySelector('[role="status"]')?.textContent).toBe("Film wstrzymany");
  expect(container.textContent).not.toContain("Powstaje");
  expect(card.querySelector(".own-badge, .animate-spin")).toBeNull();
  // Jedna kopia: bez podsumowania „1 wstrzymane” powtarzającego kafelek.
  expect(container.querySelector(".pane-side")?.textContent).not.toContain("wstrzyman");
  const opener = [...card.querySelectorAll("button")].find(b => b.textContent === "Wzór reklamy")!;
  opener.focus();
  await act(async () => { opener.click(); });
  const box = dialog()!;
  expect(box.getAttribute("aria-modal")).toBe("true");
  expect(document.activeElement).toBe(box);
  expect(box.textContent).toContain("Zlecenie zatrzymało się, zanim powstał plik.");
  expect(box.querySelector("details summary")?.textContent).toBe("Opis z produkcji");
  expect(box.textContent).toContain(blocker);
  // Wzór konkurencji obok, nasza kopia bez udawanego pliku.
  expect(box.querySelector('[aria-label="Odtwórz film konkurencji 900000107"]')).not.toBeNull();
  expect(box.querySelector('[aria-label^="Odtwórz nasz film"]')).toBeNull();
  // Tab krąży w oknie.
  const items = [...box.querySelectorAll<HTMLElement>("button, summary")];
  items.at(-1)!.focus();
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
  expect(box.contains(document.activeElement)).toBe(true);
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(dialog()).toBeNull();
  expect(document.activeElement).toBe(opener);
});
