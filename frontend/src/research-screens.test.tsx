// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ResearchScreens } from "./components/research-screens";

// Screeny do researchu: odczyt AI widać pod screenem, a wgranie od razu zleca czytanie.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); };
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

it("pokazuje odczyt AI, a wklejony screen wgrywa z dopiskiem i zleca czytanie", async () => {
  const scanned = { id: "s1", created_at: "", note: "opinie z Amazona", scan: { rodzaj: "opinie klientów", streszczenie: "Sierść wraca na kanapę.", cytaty: [{ tekst: "Hair everywhere", tlumaczenie: "Wszędzie sierść" }], bole: ["sierść"], pragnienia: [], fakty: [], jezyk_klientow: [] } };
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/research-screens") && (init?.method ?? "GET") === "POST") return Response.json({ id: "s2" }, { status: 201 });
    if (url.endsWith("/stages/own/start")) return Response.json({ id: "job", created: true }, { status: 202 });
    return Response.json({ screens: [scanned] });
  });
  await act(async () => { root.render(<ResearchScreens productId="p1" />); await flush(); });
  expect(container.textContent).toContain("Sierść wraca na kanapę.");expect(container.textContent).toContain("opinie z Amazona");
  const file = new File([new Uint8Array([137, 80, 78, 71])], "screen.png", { type: "image/png" });
  await act(async () => {
    const event = new Event("paste", { bubbles: true, cancelable: true }) as any;
    event.clipboardData = { files: [file] };
    document.dispatchEvent(event); await flush();
  });
  const upload = transport.mock.calls.find(([url, init]) => String(url).endsWith("/research-screens") && init?.method === "POST")!;
  expect((upload[1]!.body as FormData).get("file")).toBeTruthy();
  const start = transport.mock.calls.find(([url]) => String(url).endsWith("/stages/own/start"))!;
  expect(JSON.parse(String(start[1]!.body)).own).toEqual({ job: "screens" });
  expect(container.textContent).toContain("AI czyta screeny");
});

it("czytanie od nowa: nieprzeczytane, wszystkie i pojedynczy screen; w trakcie czytania widać postęp zamiast przycisków", async () => {
  const scanned = { id: "s1", created_at: "", note: "", scan: { rodzaj: "opinie klientów", streszczenie: "OK", cytaty: [], bole: [], pragnienia: [], fakty: [], jezyk_klientow: [] } };
  const unread = { id: "s2", created_at: "", note: "", scan: null };
  let active: any = null;
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    if (String(input).endsWith("/stages/own/start")) return Response.json({ id: "job", created: true }, { status: 202 });
    return Response.json({ screens: [scanned, unread], active });
  });
  await act(async () => { root.render(<ResearchScreens productId="p1" />); await flush(); });
  const click = async (label: string) => { await act(async () => { [...container.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!.click(); await flush(); }); };
  const sent = () => transport.mock.calls.filter(([url]) => String(url).endsWith("/stages/own/start")).map(([, init]) => JSON.parse(String(init!.body)).own);
  await click("Przeczytaj nieprzeczytane (1)");
  await click("Przeczytaj wszystkie od nowa");
  await click("Przeczytaj ponownie");
  expect(sent()).toEqual([{ job: "screens" }, { job: "screens", again: true }, { job: "screens", ids: ["s1"] }]);
  active = { job: "screens", message: "Czytam screen 3/9" };
  await act(async () => { root.render(<ResearchScreens productId="p2" />); await flush(); });
  expect(container.textContent).toContain("AI czyta screeny — Czytam screen 3/9");
  expect(container.textContent).not.toContain("Przeczytaj wszystkie od nowa");
});
