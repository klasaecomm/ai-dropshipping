// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProductWorkspace } from "./components/visual-product-workspace";
import type { CopyRecovery } from "./lib/types";
vi.mock("./lib/confirm", async original => ({ ...(await original<typeof import("./lib/confirm")>()), askConfirm: vi.fn(async () => true) }));

// Zamiast „Kopia czeka na potwierdzenie filmu z Higgsfield” bez przyczyny i bez wznowienia panel pokazuje stan uzgadniania z backendu: co system robi sam, a akcję człowieka tylko przy nierozstrzygniętym fakcie.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); sessionStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)); };
const base: CopyRecovery = { state: "checking", provider: "higgsfield", model: "seedance_2_5", kind: "video", created_at: "2026-10-22T20:01:26Z", next_at: null, call_id: "c1",
  provider_id: null, fact: null, error: null, required_credits: null, can_confirm: false, reason: null };
const result = { creative_flow: "copy_v1", creatives: [], missing_requirements: ["Reklama internet-700000: Zapisano zlecenia; nie powtórz generacji."] };
// Kafelek filmu bez pliku z zatrzymanej sesji.
const stopped = { copy_job_id: "j1", source_ad_id: "internet-700000", source_asset_id: "a1", status: "blocked", blocker: "Istnieje wcześniejsza rezerwacja video-main-0-15 bez provider_id.", session: { status: "partial", message: "" },
  output_asset_id: null, duration_seconds: 15, loading: false, item: { source_ad_id: "internet-700000", source_video_asset_id: "a1", media_type: "video", format: "9:16", copy_job_id: "j1", asset_id: null, title: "Kopia filmu internet-700000",
    recovered: false, loading: false, stopped: true, blocker: "Istnieje wcześniejsza rezerwacja video-main-0-15 bez provider_id.", review: { publication_ready: false, awaiting_listen: false, issues: [] } } };
async function mount(recovery: CopyRecovery | null, extra: Record<string, unknown> = {}) {
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    if (url.includes("/provider-not-started")) return Response.json({ ok: true });
    if (url.includes("/api/sessions/")) return Response.json({ session: { id: "s1", stage: "creatives", status: "partial", result, copy_recovery: recovery, ...extra }, calls: [], assets: [] });
    if (url.startsWith("/api/products/p1") && !url.includes("/colors")) return Response.json({ product: { id: "p1", name: "Szlafrok" }, stages: [{ key: "creatives", status: "partial", session_id: "s1", result }], sessions: [], assets: [], copy_video_progress: [stopped] });
    return Response.json({});
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="creatives" onBack={() => {}} />); await settle(); });
  return transport;
}
// Atrapa nie ma dostawcy ani reklam konkurencji, więc obok stoją ich notki; sprawdzamy notkę zlecenia kopii.
const note = () => [...container.querySelectorAll(".status-note")].find(n => /Higgsfield|Kopia wznawia/.test(n.querySelector(".status-note-title")?.textContent ?? ""))!;

it("sprawdzanie zlecenia u dostawcy to praca systemu: bez akcji człowieka i bez „czeka na potwierdzenie”", async () => {
  await mount(base);
  expect(note().querySelector(".status-note-title")?.textContent).toBe("Sprawdzam zlecenie w Higgsfield");
  expect(note().textContent).toContain("film seedance_2_5 z");
  expect(note().querySelector(".status-note-text")?.textContent).toBe("Czytam historię i kredyty — bez opłaty.");
  expect(container.textContent).not.toContain("potwierdzenie");
  expect(container.textContent).not.toContain("Nie wiadomo, czy zlecenie ruszyło");
  expect(note().querySelector("button")).toBeNull();
  // Stan etapu mówi to samo co notka, nie „Wstrzymane”.
  expect(container.querySelector(".stage-head")?.textContent).toContain("Sprawdzam");
});

it("rozróżnia odbiór, brak dostępu, kredyty i samodzielne wznowienie", async () => {
  await mount({ ...base, state: "provider_unreachable", error: "MCP HTTP 502", next_at: "2026-10-30T18:30:00Z" });
  expect(note().querySelector(".status-note-title")?.textContent).toBe("Brak dostępu do Higgsfield");
  expect(note().querySelector("details")?.textContent).toContain("MCP HTTP 502");
  await act(async () => root.unmount()); root = createRoot(container);
  await mount({ ...base, state: "credits", required_credits: 105 }, { provider_retry_at: "2026-10-30T18:30:00Z" });
  expect(note().querySelector(".status-note-title")?.textContent).toBe("Za mało kredytów w Higgsfield");
  expect(note().textContent).toContain("ok. 105 kredytów");
  await act(async () => root.unmount()); root = createRoot(container);
  await mount({ ...base, state: "resuming", fact: "Higgsfield nie przyjął tego zlecenia: brak go w historii zleceń dostawcy i w wydatkach kredytów." }, { provider_retry_at: "2026-10-30T18:30:00Z" });
  expect(note().querySelector(".status-note-title")?.textContent).toBe("Kopia wznawia się sama");
  expect(note().querySelector(".status-note-text")?.textContent).toBe("Higgsfield nie przyjął — dokańczam kopie.");
  expect(note().querySelector("details")?.textContent).toContain("Ten sam budżet i model");
  await act(async () => root.unmount()); root = createRoot(container);
  await mount({ ...base, state: "collecting", provider_id: "8f2c1a9e-0000-4000-8000-000000000000", fact: "Zlecenie 8f2c1a9e u Higgsfield: in_progress." });
  expect(note().querySelector(".status-note-title")?.textContent).toBe("Odbieram film z Higgsfield");
});

it("nierozstrzygnięty fakt pokazuje konkretną przyczynę i jedną akcję, która zamyka dokładnie to zlecenie", async () => {
  const fact = "Higgsfield pobrał kredyty za seedance_2_5 w 22.10, 21:59–22:12 (1×), a w historii jest 1 zlecenie tego modelu. Wydatek nie ma numeru zlecenia, więc nie da się wykluczyć, że to ta operacja.";
  const transport = await mount({ ...base, state: "unresolved", fact, reason: "model_spend", can_confirm: true, next_at: "2026-10-31T00:00:00Z" });
  expect(note().querySelector(".status-note-title")?.textContent).toBe("Zlecenie Higgsfield do rozstrzygnięcia");
  expect(note().querySelector(".status-note-text")?.textContent).toBe("Kredyty za ten model pobrane w tym czasie.");
  expect(note().querySelector("details")?.textContent).toContain(fact);
  const action = [...note().querySelectorAll("button")].find(b => b.textContent?.includes("Higgsfield go nie przyjął — wznów"))!;
  expect(action).toBeTruthy();
  await act(async () => { action.click(); await settle(); });
  const post = transport.mock.calls.find(([url]) => String(url).includes("/provider-not-started"))!;
  expect(String(post[0])).toBe("/api/sessions/s1/provider-not-started");
  expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ call_id: "c1" });
});
