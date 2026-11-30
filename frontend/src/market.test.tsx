// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MarketSelect } from "./components/market-select";
import { countries, countryFlag, forCountries, loadMarkets, marketFlag, startProblems, withMarket } from "./lib/market";
import { api, requestId } from "./lib/api";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
const profile = (id: string, kraj: string, jezyk: string, currency: string) => ({ id, version: 1, country: id.slice(3), content_locale: id, language: id.slice(0, 2), currency, path: id.toLowerCase(), pl: { kraj, w_kraju: "", jezyk, po: "" }, capabilities: { content: true, speech: true, store: true, mail: true, pricing: true } });
const profiles = [profile("pl-PL", "Polska", "polski", "PLN"), profile("de-DE", "Niemcy", "niemiecki", "EUR"), profile("cs-CZ", "Czechy", "czeski", "CZK"), profile("fr-BE", "Belgia", "francuski", "EUR")];
let setting: any;
beforeEach(() => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); sessionStorage.clear();
  setting = { market_id: "pl-PL", market_ids: ["pl-PL"], revision: 3, label: "Polska · polski · PLN", profile: profiles[0] };
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });

// Kraje nowych prac: przycisk z flagami jak filtry Produktów, w środku kraje
// z flagą, językiem i walutą, gwiazdka rynku głównego; zapis jednym przyciskiem z potwierdzeniem kosztu × liczba krajów.
const option = (kraj: string) => [...host.querySelectorAll<HTMLButtonElement>(".market-option .filter-option")].find((b) => b.textContent?.includes(kraj))!;
const star = (kraj: string) => [...host.querySelectorAll(".market-option")].find((o) => o.querySelector(".filter-option")?.textContent?.includes(kraj))!.querySelector<HTMLButtonElement>(".market-main")!;
const save = () => host.querySelector<HTMLButtonElement>(".market-save")!;
it("kraje nowych prac: flagi w nagłówku, kilka krajów naraz, rynek główny gwiazdką, zapis z rewizją karty i zlecenia z rewizją", async () => {
  const puts: any[] = [], posts: any[] = [], confirms: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const u = String(url);
    if (u === "/api/markets") return Response.json({ profiles, setting });
    if (u === "/api/settings/market" && init?.method === "PUT") { const b = JSON.parse(String(init.body)); puts.push(b);
      if (b.expected_revision !== setting.revision) return Response.json({ error: "Rynek zmieniono w międzyczasie (inna karta)." }, { status: 409 });
      const main = profiles.find((p) => p.id === b.market_ids[0])!;
      setting = { market_id: main.id, market_ids: b.market_ids, revision: setting.revision + 1, label: `${main.pl.kraj} · ${main.pl.jezyk} · ${main.currency}`, profile: main }; return Response.json(setting); }
    if (u === "/api/settings/market") return Response.json(setting);
    posts.push({ url: u, body: JSON.parse(String(init?.body ?? "{}")) }); return Response.json({ id: "s1", created: true });
  });
  await act(async () => { root.render(<MarketSelect />); }); await act(flush);
  // Bez natywnej listy: przycisk z flagą i podpisem „Kraje”, w środku kraje z flagą, językiem i walutą (kwadrat — kilka naraz).
  expect(host.querySelector("select")).toBeNull();
  const summary = host.querySelector(".market-select .filter-menu > summary")!;
  expect(summary.querySelector(".market-select-flags")?.textContent).toBe("🇵🇱");
  expect(summary.textContent).toContain("Kraje");
  expect([...host.querySelectorAll(".market-option .filter-option")].map((b) => [b.getAttribute("role"), b.getAttribute("aria-checked"), b.querySelector(".filter-option-text")?.textContent]))
    .toEqual([["menuitemcheckbox", "true", "🇵🇱 Polskapolski · PLN"], ["menuitemcheckbox", "false", "🇩🇪 Niemcyniemiecki · EUR"], ["menuitemcheckbox", "false", "🇨🇿 Czechyczeski · CZK"], ["menuitemcheckbox", "false", "🇧🇪 FR Belgiafrancuski · EUR"]]);
  // Jedynego kraju nie da się odznaczyć; zapis wyłączony, dopóki nic się nie zmieniło.
  expect(option("Polska").disabled).toBe(true);
  expect(save().disabled).toBe(true);
  const plRequest = requestId("own:k");
  await act(async () => { option("Niemcy").click(); }); await act(flush);
  await act(async () => { option("Czechy").click(); }); await act(flush);
  expect(host.querySelector(".market-select-foot")?.textContent).toContain("dla każdego z 3 krajów (koszt × 3)");
  // Rynek główny: gwiazdka przy zaznaczonym kraju przenosi go na początek.
  expect(star("Belgia").disabled).toBe(true);
  await act(async () => { star("Niemcy").click(); }); await act(flush);
  expect([star("Niemcy").getAttribute("aria-pressed"), star("Niemcy").getAttribute("aria-label"), star("Polska").getAttribute("aria-label")]).toEqual(["true", "Niemcy — rynek główny", "Ustaw jako rynek główny: Polska"]);
  await act(async () => { save().click(); }); await act(flush);
  // Potwierdzenie w panelu (nie systemowe okienko) z kosztem × liczba krajów.
  confirms.push(document.querySelector(".app-confirm-box p")!.textContent!);
  expect(confirms[0]).toContain("🇩🇪 Niemcy (główny), 🇵🇱 Polska, 🇨🇿 Czechy");
  expect(confirms[0]).toContain("Nowe reklamy (kopie konkurencji i Własne) powstaną od zera dla każdego zaznaczonego kraju — koszt × liczba krajów (3 kraje)");
  expect(confirms[0]).toContain("biorą rynek główny: Niemcy");
  await act(async () => { document.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); }); await act(flush);
  expect(puts).toEqual([{ market_ids: ["de-DE", "pl-PL", "cs-CZ"], expected_revision: 3 }]);
  expect(summary.querySelector(".market-select-flags")?.textContent).toBe("🇩🇪🇵🇱🇨🇿");
  // Ta sama czynność po zmianie krajów dostaje nowy identyfikator zlecenia (inna intencja).
  expect(requestId("own:k")).not.toBe(plRequest);
  await api("/api/products/p1/stages/own/start", { request_id: "r", own: { job: "concepts" } });
  await api("/api/store-builder", { action: "save", product_id: "p1" });
  await api("/api/meta/launch", { productId: "p1" });
  await api("/api/products/p1/brand/approve", { session_id: "x" });
  expect(posts.map((p) => p.body)).toEqual([
    { request_id: "r", own: { job: "concepts" }, market_revision: 4 },
    { action: "save", product_id: "p1", market_revision: 4 },
    { productId: "p1", marketId: "de-DE" },
    { session_id: "x" },
  ]);
  // Zapisy powyżej odświeżają odpytywane ekrany (lib/api.ts DATA_CHANGED) — ten odczyt kończy się przed zmianą w innej karcie.
  await act(flush);
  // Inna karta zmieniła kraje: nieaktualna rewizja to błąd, nie ciche nadpisanie.
  setting = { ...setting, revision: 9 };
  await act(async () => { option("Belgia").click(); }); await act(flush);
  await act(async () => { save().click(); }); await act(flush);
  await act(async () => { document.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); }); await act(flush);
  expect(host.textContent).toContain("Rynek zmieniono w międzyczasie");
});

it("flaga z kodu kraju, kod języka przy Belgii i Szwajcarii, liczba krajów i problemy startu po krajach", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ profiles, setting: { ...setting, market_ids: ["pl-PL", "de-DE"] } }));
  await loadMarkets();
  expect(countryFlag("pl")).toBe("🇵🇱");expect(countryFlag("GB")).toBe("🇬🇧");expect(countryFlag("?")).toBe("🏳️");
  expect(marketFlag({ id: "fr-BE", country: "BE" })).toEqual({ flag: "🇧🇪", lang: "FR" });
  expect(marketFlag({ id: "de-CH" })).toEqual({ flag: "🇨🇭", lang: "DE" });
  expect(marketFlag({ id: "de-DE", country: "DE" })).toEqual({ flag: "🇩🇪", lang: null });
  expect([1, 2, 5, 22].map(countries)).toEqual(["1 kraj", "2 kraje", "5 krajów", "22 kraje"]);
  expect(forCountries(1)).toBe("");expect(forCountries(3)).toBe(" · 3 kraje");
  expect(startProblems({ id: "a", created: true })).toBeNull();
  expect(startProblems({ id: "a", created: true, sessions: [{ market_id: "pl-PL", id: "a", created: true }, { market_id: "de-DE", error: "Ten etap produktu już trwa (rynek: Niemcy)." }] }))
    .toBe("Ruszyło dla: Polska. Nie ruszyło dla: Niemcy — Ten etap produktu już trwa (rynek: Niemcy).");
  // Identyfikator zlecenia związany z zestawem krajów; sam „pl-PL” zachowuje zapis sprzed wielu rynków.
  sessionStorage.setItem("k", "11111111-1111-4111-8111-111111111111|pl-PL,de-DE");
  expect(requestId("k")).toBe("11111111-1111-4111-8111-111111111111");
});

it("zapisany identyfikator sprzed rynków zostaje dla Polski", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ profiles, setting }));
  await loadMarkets();
  sessionStorage.setItem("old", "11111111-1111-4111-8111-111111111111");
  expect(requestId("old")).toBe("11111111-1111-4111-8111-111111111111");
  expect(withMarket("/api/products/p/stages/creatives/start", { request_id: "x" })).toEqual({ request_id: "x", market_revision: 3 });
});
