// @vitest-environment happy-dom
// „Szukaj z AI” z Instagramem: źródła do zaznaczenia w tej samej sesji, liczniki postępu, dowody pod wierszem produktu
// („brak danych” zamiast zera) i ocena operatora osobno dla produktu i profilu.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SearchPage } from "./components/search";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement, root: Root;
const button = (label: string) => [...container.querySelectorAll("button")].find((item) => item.textContent?.includes(label))!;
const session = { id: "s1", status: "partial", message: "Instagram: zapisano 1 z 5 produktów.", created_at: "2026-10-28T13:00:00Z", budget_units: 1, used_units: 0, target: 5, can_resume: true,
  settings: { sources: ["instagram"], instagram: { target: 5, minutes: 30 } } };
const product = { id: "p1", name: "Stolik do puzzli", family: "stolik", brand_name: "Kanapka", created_at: "2026-10-28T13:05:00Z", reviews: null,
  ad: { source: "instagram", manual: true, instagram_source: { handle: "kanapka.example", profile_url: "https://www.instagram.com/kanapka.example/" },
    instagram: { summary: "Stolik na oparcie kanapy do puzzli.", store: { url: "https://kanapka.example/p", confirmed: true }, price: null, gift: { potential: true },
      materials: [{ url: "https://www.instagram.com/reel/A/", published_at: "2026-10-01", views: 135000, likes: null, comments: 0 }], caveats: ["Brak ceny."] } } };
const detail = { session, results: [product], calls: [], instagram: { settings: { account: "konto.testowe", stream: "feed", minutes: 30, target: 5 }, phase: "finished", login: null,
  counters: { viewed: 174, skipped: 150, profiles: 9, duplicates: 2, saved: 1, likes: 5, follows: 3, not_interested: 9 }, limitations: [], summary: null } };
const status = { account: "konto.testowe", worker: { id: "worker-1", online: true, browser_ready: true }, login: { state: "ok", logged_in: true, username: "konto.testowe", checked_at: "2026-10-28T13:00:00Z", source: "check" }, checking: false };
let posts: { url: string; body: any }[] = [];
beforeEach(() => {
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); posts = [];
  localStorage.setItem("search:sources", JSON.stringify(["gethookd", "instagram"]));
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") { posts.push({ url, body: JSON.parse(String(init.body)) }); return Response.json(url.includes("/review") ? { review: {} } : { id: "s2", created: true }); }
    if (url.endsWith("/api/search/instagram")) return Response.json(status);
    if (url.endsWith("/api/search/sessions")) return Response.json({ sessions: [session], configured: true });
    return Response.json(detail);
  });
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); localStorage.clear(); });
const render = async () => act(async () => { root.render(<SearchPage onOpen={() => {}} onBack={() => {}} />); await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0)); });

it("pokazuje stan konta, liczniki i dowody; brak odczytu to „brak danych”, zero zostaje zerem", async () => {
  await render();
  expect(container.textContent).toContain("Zalogowane jako @konto.testowe");
  const counters = container.querySelector(".ig-counters")!.textContent!;
  for (const text of ["Przejrzano174", "Pominięto150", "Profile9", "Nowe produkty1 z 5", "Powtórki2"]) expect(counters).toContain(text);
  expect(container.querySelector(".ig-interactions")!.textContent).toContain("Polubienia 5");
  const evidence = container.querySelector(".ig-evidence")!.textContent!;
  expect(evidence).toContain("Otwórz Instagram @kanapka.example");
  expect(evidence).toContain("135 tys. wyśw.");expect(evidence).toContain("polub. — brak danych");expect(evidence).toContain("0 kom.");
  expect(evidence).toContain("cena: brak danych");
  // Sesja tylko z Instagramem: bez linii kredytów GetHookd, w historii widać źródło.
  expect(container.querySelector(".search-meta")!.textContent).not.toContain("kredytów GetHookd");
  expect(container.querySelector(".search-history .filter-menu-pop")!.textContent).toContain("Instagram · ");
  // Propozycje to ta sama lista co Produkty; dowody i ocena pod wierszem produktu z Instagrama.
  expect(container.querySelector(".product-list .product-row")).toBeTruthy();
  expect(container.querySelector(".row-extra .ig-evidence")).toBeTruthy();
});

it("„Szukaj produktów” wysyła zaznaczone źródła i domyślne ustawienia Instagrama w jednej sesji", async () => {
  await render();
  await act(async () => { button("Szukaj produktów").click(); await new Promise((r) => setTimeout(r, 0)); });
  const start = posts.find((p) => p.url.endsWith("/api/search/sessions/start"))!;
  expect(start.body).toMatchObject({ sources: ["gethookd", "instagram"], instagram: { stream: "feed", minutes: 30, target: 5 }, target: 10 });
});

it("ocena operatora: osobno produkt i profil, z powodem", async () => {
  await render();
  await act(async () => { button("Profil: oceń").click(); });
  await act(async () => { button("Zły profil").click(); });
  await act(async () => { button("Zapisz ocenę").click(); await new Promise((r) => setTimeout(r, 0)); });
  expect(posts.find((p) => p.url.endsWith("/api/products/p1/review"))!.body).toEqual({ scope: "profile", verdict: "bad_profile", note: "" });
});
