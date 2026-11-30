import { describe, expect, it } from "vitest";
import { inProgress, lastUpdate, needsAction, positionOf, trackOf } from "./pipeline";

// Ścieżka produktu na liście: konkurencja → AliExpress → research → marka → reklamy → sklep.
const stage = (key: string, status: string, result?: any, extra: any = {}) => ({ key, status, result, session_id: `${key}-s`, ...extra });
const ready = stage("supplier", "completed", { selected_product: { ready: true } });
const approved = stage("brand", "completed", { approval: { status: "approved" } });
const states = (stages: any[], extra: any = {}) => Object.fromEntries(trackOf({ stages, ...extra }).map(block => [block.key, block.state]));

describe("ścieżka produktu", () => {
  it("nowy produkt: wszystko do zrobienia, nasze etapy czekają na dostawcę", () => {
    expect(states([])).toEqual({ ads: "todo", store: "todo", supplier: "locked", research: "locked", brand: "locked", creatives: "locked", page: "locked", facebook: "locked", campaign: "locked" });
    expect(positionOf({ stages: [] })).toBe("competition");
    // Ptaszek „Gotowy do kampanii” to filtr listy, nie etap: produkt zostaje na swoim etapie.
    expect(positionOf({ stages: [], campaign_ready_at: "2026-10-21T10:00:00Z" })).toBe("competition");
  });

  it("reklamy dodane ręcznie liczą się bez żadnego szukania (wynik z evidence przy etapie „idle”)", () => {
    expect(states([{ key: "ads", status: "idle", result: { ads: [{ id: "operator-1", source: "operator" }] } }, stage("store", "completed", {})]))
      .toMatchObject({ ads: "done", store: "done", supplier: "todo" });
    expect(states([{ key: "ads", status: "idle", result: { ads: [], operator_links: [{ url: "https://x.example" }] } }])).toMatchObject({ ads: "todo" });
  });

  it("gotowe, w toku, błąd i decyzja mają własne stany", () => {
    expect(states([stage("ads", "partial", { ads: [{ id: 1 }] }), stage("store", "running"), stage("supplier", "partial")]))
      .toMatchObject({ ads: "done", store: "running", supplier: "attention", research: "locked" });
    expect(states([ready, stage("research", "completed"), stage("brand", "completed", { approval: { status: "pending" } })]))
      .toMatchObject({ research: "done", brand: "attention", creatives: "locked" });
    expect(states([ready, stage("research", "failed")])).toMatchObject({ research: "error", brand: "locked" });
    expect(states([ready, stage("research", "completed", undefined, { outdated: "Research opisuje inną ofertę." })])).toMatchObject({ research: "attention", brand: "locked" });
    expect(states([stage("ads", "failed", undefined, { message: "Podaj markę, na której reklamach się wzorujemy." })])).toMatchObject({ ads: "error" });
    expect(states([stage("ads", "partial", { brand_candidates: [{ id: 1 }] })])).toMatchObject({ ads: "attention" });
  });

  it("nasze reklamy łączą kopie i Własne; sklep bierze stan budowy z listy produktów", () => {
    const base = [ready, stage("research", "completed"), approved];
    expect(states([...base, stage("creatives", "partial", { creatives: [] }), stage("own", "completed")])).toMatchObject({ creatives: "done", page: "todo" });
    expect(states([...base, stage("creatives", "failed", { creatives: [{}, {}] })])).toMatchObject({ creatives: "error" });
    expect(states([...base, stage("own", "running")])).toMatchObject({ creatives: "running" });
    expect(states(base, { store_status: "building" })).toMatchObject({ page: "running" });
    expect(states(base, { store_status: "failed" })).toMatchObject({ page: "error" });
    expect(states(base, { store_status: "awaiting_publish" })).toMatchObject({ page: "attention" });
    expect(states(base, { store_status: "failed", store_ready: true })).toMatchObject({ page: "done" });
  });

  it("produkt jest na pierwszym niegotowym etapie; trwający albo stojący etap trzyma go u siebie", () => {
    const base = [stage("ads", "completed"), stage("store", "completed"), ready, stage("research", "completed"), approved];
    expect(positionOf({ stages: [stage("supplier", "failed")] })).toBe("supplier");
    expect(positionOf({ stages: [...base, stage("own", "completed")] })).toBe("store");
    expect(positionOf({ stages: [...base, stage("creatives", "failed", { creatives: [{}] })] })).toBe("creatives");
    // Gotowy sklep prowadzi dalej: Strona FB → kampania (decyzja „uruchom”) → działa. Strona w kolejce
    // trzyma produkt u siebie; reklamy idą tylko ze Strony marki, więc bez niej kampania czeka (panel kampanii).
    expect(positionOf({ stages: [...base, stage("own", "completed")], store_ready: true })).toBe("facebook");
    expect(positionOf({ stages: [...base, stage("own", "completed")], store_ready: true, facebook_status: "queued" })).toBe("facebook");
    expect(positionOf({ stages: [...base, stage("own", "completed")], store_ready: true, facebook_status: "ready" })).toBe("campaign");
    expect(positionOf({ stages: [...base, stage("own", "completed")], store_ready: true, facebook_status: "ready", campaign_status: "completed" })).toBe("live");
    // Kampania z panelu powstaje wstrzymana: do pierwszego „Wznów” produkt stoi na kampanii, nie „działa”.
    expect(positionOf({ stages: [...base, stage("own", "completed")], store_ready: true, facebook_status: "ready", campaign_status: "completed", campaign_waiting: true })).toBe("campaign");
    // Pominięty sklep konkurencji nie trzyma produktu z tyłu, gdy praca poszła dalej.
    expect(positionOf({ stages: [stage("ads", "completed"), ready, stage("research", "running")] })).toBe("research");
    expect(positionOf({ stages: [stage("ads", "completed"), ready, stage("research", "completed"), stage("brand", "completed", { approval: { status: "pending" } })] })).toBe("brand");
  });

  it("w toku z podetapem: sklep (wygląd → sprzedaż → publikacja), kolejka Strony FB i kampania", () => {
    const base = [ready, stage("research", "completed"), approved, stage("own", "completed")];
    const note = (key: string, extra: any = {}, stages: any[] = base) => trackOf({ stages, ...extra }).find(block => block.key === key)!;
    expect(note("page", { store_status: "reviewing", store_sale_stage: "design" })).toMatchObject({ state: "running", note: "1/3 wygląd: odbiór" });
    expect(note("page", { store_status: "building", store_sale_stage: "sale" })).toMatchObject({ state: "running", note: "2/3 sprzedaż: budowa" });
    expect(note("page", { store_status: "publishing" })).toMatchObject({ state: "running", note: "3/3 publikacja" });
    // Sklep stojący na zatwierdzeniu ceny czeka na człowieka — nie „w kolejce”.
    expect(note("page", { store_status: "queued", store_sale_stage: "setup", store_operator_wait: "price" })).toMatchObject({ state: "attention", note: "2/3 sprzedaż: czeka na zatwierdzenie ceny" });
    expect(note("page", { store_status: "awaiting_publish" })).toMatchObject({ state: "attention", note: "3/3 czeka na publikację" });
    expect(note("research", {}, [ready, stage("research", "running", undefined, { message: "Czeka w kolejce na maszynę AI" })])).toMatchObject({ state: "running", note: "w toku: Czeka w kolejce na maszynę AI" });
    const shop = { store_ready: true };
    expect(note("facebook", { ...shop, facebook_status: "queued", facebook_queue: { enabled: true, next_attempt_at: "2026-10-27T15:58:00Z" } })).toMatchObject({ state: "running", note: expect.stringMatching(/^w kolejce, start \d\d:\d\d$/) });
    expect(note("facebook", { ...shop, facebook_status: "queued", facebook_queue: { enabled: true, paused: "Facebook nie jest zalogowany" } })).toMatchObject({ state: "attention", note: "w kolejce, wstrzymana: Facebook nie jest zalogowany" });
    expect(note("facebook", { ...shop, facebook_status: "manual", facebook_error: "brak logo" })).toMatchObject({ state: "error", note: "nie założona: brak logo" });
    // Kolejność panelu kampanii: sklep → Strona marki (z dostępem do reklam) → kampania.
    expect(note("campaign", shop)).toMatchObject({ state: "locked" });
    expect(note("campaign", { ...shop, facebook_status: "ready" })).toMatchObject({ state: "attention", note: "uruchom kampanię" });
    expect(note("facebook", { ...shop, facebook_status: "ready", facebook_promotion: "ABSENT" })).toMatchObject({ state: "attention", note: "gotowa, bez dostępu do reklam — przypisz ją do portfolio firmy w Meta" });
    expect(note("campaign", { ...shop, facebook_status: "ready", facebook_promotion: "ABSENT" })).toMatchObject({ state: "locked" });
    expect(note("facebook", { ...shop, facebook_status: "ready", facebook_promotion: "ELIGIBLE" })).toMatchObject({ state: "done", note: "gotowa" });
    // Strona dostaje adres sklepu: bez opublikowanego sklepu czeka; sklep nie czeka na Stronę.
    expect(note("facebook", { store_status: "building" })).toMatchObject({ state: "locked" });
    expect(note("facebook", { store_status: "building", facebook_status: "ready" })).toMatchObject({ state: "done" });
    expect(note("campaign", { store_status: "building" })).toMatchObject({ state: "locked" });
    expect(note("campaign", { ...shop, campaign_status: "processing" })).toMatchObject({ state: "running", note: "Meta tworzy kampanię" });
    expect(note("campaign", { ...shop, campaign_status: "rejected" })).toMatchObject({ state: "error", note: "Meta odrzuciła kampanię" });
    expect(note("campaign", { ...shop, campaign_status: "completed", campaign_waiting: true })).toMatchObject({ state: "attention", note: "utworzona, wstrzymana — czeka na uruchomienie" });
    expect(note("campaign", { ...shop, campaign_status: "completed", campaign_waiting: false })).toMatchObject({ state: "done", note: "kampania uruchomiona" });
    expect(note("campaign", { ...shop, campaign_status: "failed", campaign_id: "52000000000001" })).toMatchObject({ state: "error", note: "kampania niepełna" });
    expect(note("campaign", { ...shop, campaign_status: "failed" })).toMatchObject({ state: "error", note: "start nie udał się" });
  });

  it("wymaga akcji, w toku i ostatnia zmiana", () => {
    const failed = { stages: [stage("supplier", "failed", undefined, { updated_at: "2026-10-10T10:00:00Z" })], created_at: "2026-10-01T10:00:00Z" };
    expect(needsAction(trackOf(failed))).toBe(true);
    expect(inProgress(failed, trackOf(failed))).toBe(false);
    expect(lastUpdate(failed)).toBe("2026-10-10T10:00:00Z");
    const media = { stages: [stage("media", "running")] };
    expect(inProgress(media, trackOf(media))).toBe(true);
    expect(needsAction(trackOf({ stages: [] }))).toBe(false);
  });
});

// Oferta nie może mieć „AliExpress ✓ Gotowe” przy SKU z 0 sztuk i bez dostawy do PL. Ścieżka mówi stan oferty, a dalsze
// etapy (research, marka, kreacje) zostają odblokowane — materiały nie przepadają.
describe("dostępność wybranej oferty na ścieżce", () => {
  const offer = (offer_refresh: any) => stage("supplier", "completed", { selected_product: { ready: true, product_id: "1005090000000003", sku_id: "12000100000000011", offer_refresh } });
  const note = (stages: any[]) => trackOf({ stages }).find(block => block.key === "supplier")!.note;
  it("potwierdzona niedostępność to błąd etapu AliExpress, chwilowy brak odczytu — „nie potwierdzono”, sprawdzona — gotowe", () => {
    const unavailable = offer({ at: "2026-10-30T16:14:00Z", status: "unavailable", reason: "sku_unavailable", confirmed: { status: "unavailable", reason: "sku_unavailable" } });
    expect(states([unavailable, stage("research", "completed"), approved])).toMatchObject({ supplier: "error", research: "done", brand: "done", creatives: "todo" });
    expect(note([unavailable])).toBe("oferta niedostępna na AliExpress — wybierz inną");
    expect(positionOf({ stages: [stage("ads", "completed"), stage("store", "completed"), unavailable, stage("research", "completed"), approved] })).toBe("supplier");
    expect(needsAction(trackOf({ stages: [unavailable] }))).toBe(true);
    // Stan sprzed poprawki: błąd 502 z „90” w zapisie — nie „gotowe”.
    const legacy = offer({ at: "2026-10-29T22:14:42Z", error: "AliExpress HTTP 502: queryShippingOptionForItem return not reachable", service: "CAINIAO_FULFILLMENT_STD", delivery: "90" });
    expect(states([legacy])).toMatchObject({ supplier: "attention", research: "todo" });
    expect(note([legacy])).toBe("nie potwierdzono dostępności oferty");
    // Nieudana próba po potwierdzonej niedostępności nadal blokuje; po potwierdzonej dostępności — „nie potwierdzono”.
    expect(states([offer({ status: "unconfirmed", confirmed: { status: "unavailable", reason: "sku_unavailable" } })]).supplier).toBe("error");
    expect(states([offer({ status: "unconfirmed", confirmed: { status: "available" } })]).supplier).toBe("attention");
    expect(states([offer({ at: "2026-10-30T16:14:00Z", status: "available", confirmed: { status: "available" } })]).supplier).toBe("done");
    // Nowe szukanie dostawcy w toku: stan pracy, nie stara oferta.
    expect(states([stage("supplier", "running")]).supplier).toBe("running");
  });
});
