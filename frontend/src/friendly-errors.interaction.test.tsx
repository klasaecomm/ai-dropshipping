// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ProductWorkspace } from "./components/visual-product-workspace";
import { SearchPage } from "./components/search";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement, root: Root;
const product = {
  id: "p1",
  name: "Rękawica",
  landing_page: "https://example.com/product",
};
const logo = {
  id: "logo1",
  session_id: "s1",
  kind: "generated",
  mime_type: "image/png",
  url: "/api/assets/logo1",
  metadata: { purpose: "logo" },
};
const raw =
  "Ocena wizualna AI HTTP 502: Our servers are currently overloaded. Please try again later. Wynik płatnej operacji niepewny.";
const button = (label: string) =>
  [...container.querySelectorAll("button")].find((item) =>
    item.textContent?.includes(label),
  )!;
async function mount(session: any, calls: any[] = [], assets: any[] = [logo]) {
  const transport = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) =>
      Response.json(
        String(input).includes("/sessions/")
          ? { session, calls, assets }
          : {
              product,
              stages: [
                // Nowa wersja marki powstaje z researchu i produktu AliExpress, więc produkt ma już oba.
                { key: "supplier", status: "completed", session_id: "sup1", result: { selected_product: { ready: true } } },
                { key: "research", status: "completed", session_id: "r1", result: { documents: {} } },
                { key: "brand", status: session.status, session_id: "s1" },
              ],
              sessions: [session],
              assets,
            },
      ),
    );
  await act(async () => {
    root.render(
      <ProductWorkspace id="p1" initialTab="brand" onBack={() => {}} />,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return transport;
}
beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  sessionStorage.clear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("keeps the saved logo visible, explains overload and prevents starting over with an unresolved paid review", async () => {
  const transport = await mount(
    { id: "s1", status: "interrupted", error: raw, can_resume: false },
    [{ tool: "inspect_media", paid: true, status: "uncertain" }],
  );
  expect(container.querySelector('.status-note[data-tone="warning"]')?.textContent).toContain(
    "Ocena logo nie została dokończona",
  );
  expect(container.textContent).toContain("przeciążony");
  expect(container.textContent).toContain("Logo jest zapisane");
  expect(container.querySelector('img[src="/api/assets/logo1"]')).toBeTruthy();
  for (const hidden of [
    "HTTP",
    "502",
    "Our servers",
    "Wynik płatnej operacji niepewny",
    "Brak gotowej marki.",
  ])
    expect(container.textContent).not.toContain(hidden);
  expect(button("Wygeneruj nową wersję").disabled).toBe(true);
  expect(button("Wznów z zapisanych danych")).toBeUndefined();
  await act(async () => button("Wygeneruj nową wersję").click());
  expect(transport.mock.calls.every(([, init]) => init?.method === "GET")).toBe(
    true,
  );
});
it("also blocks an unresolved review when an older response omits can_resume", async () => {
  await mount({ id: "s1", status: "interrupted", error: raw }, [
    { tool: "inspect_media", paid: true, status: "uncertain" },
  ]);
  expect(button("Wygeneruj nową wersję").disabled).toBe(true);
  expect(button("Wznów z zapisanych danych")).toBeUndefined();
});
it("does not erase an action failure when background polling succeeds", async () => {
  const transport = await mount({
    id: "s1",
    status: "failed",
    error: "timeout",
    can_resume: true,
  });
  vi.useFakeTimers();
  const original = transport.getMockImplementation()!;
  transport.mockImplementation((input, init) =>
    String(input).endsWith("/resume")
      ? Promise.resolve(Response.json({ error: "ECONNRESET" }, { status: 503 }))
      : original(input, init),
  );
  await act(async () => {
    button("Wznów z zapisanych danych").click();
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(container.textContent).toContain("Połączenie zostało przerwane");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4000);
  });
  expect(container.textContent).toContain("Połączenie zostało przerwane");
  expect(container.textContent).not.toContain("ECONNRESET");
});
it("resumes a missing logo assessment only on click, acknowledging the exact old call and keeping the saved logo", async () => {
  const transport = await mount({
    id: "s1", status: "interrupted", error: raw, can_resume: false,
    can_continue_after_missing_response: true, can_restart_after_missing_response: true,
    missing_response_call_ids: ["review1"],
  }, [{ id: "review1", tool: "inspect_media", paid: true, status: "uncertain" }]);
  expect(button("Wznów z zapisanych danych").disabled).toBe(false);
  expect(button("Wygeneruj nową wersję").disabled).toBe(false);
  expect(container.textContent).toContain("koszt poprzedniej próby pozostaje niepotwierdzony");
  expect(container.textContent).not.toContain("Rozpoczynanie etapu od nowa jest zablokowane");
  expect(transport.mock.calls.every(([, init]) => init?.method === "GET")).toBe(true);
  await act(async () => button("Wznów z zapisanych danych").click());
  const posts = transport.mock.calls.filter(([, init]) => init?.method === "POST");
  expect(posts).toHaveLength(1);
  expect(posts[0][0]).toBe("/api/sessions/s1/resume");
  expect(JSON.parse(String(posts[0][1]?.body))).toEqual({ acknowledge_missing_response: true, confirmed_call_ids: ["review1"] });
  expect(container.querySelector('img[src="/api/assets/logo1"]')).toBeTruthy();
});
it("explicitly requests a new generation instead of reusing the old result", async () => {
  const transport = await mount({
    id: "s1", status: "interrupted", error: raw, can_resume: false,
    can_continue_after_missing_response: true, can_restart_after_missing_response: true,
    missing_response_call_ids: ["review1"],
  }, [{ id: "review1", tool: "inspect_media", paid: true, status: "uncertain" }]);
  await act(async () => button("Wygeneruj nową wersję").click());
  const posts = transport.mock.calls.filter(([, init]) => init?.method === "POST");
  expect(posts).toHaveLength(1);
  expect(posts[0][0]).toBe("/api/products/p1/stages/brand/start");
  expect(JSON.parse(String(posts[0][1]?.body))).toMatchObject({new_version: true, recovery_session_id: "s1", acknowledge_missing_response: true, confirmed_call_ids: ["review1"]});
});
it("explains a search failure even without a progress message and hides technical resume reasons", async () => {
  const session = {
    id: "search1",
    status: "interrupted",
    error: raw,
    resume_reason: "HTTP 502 provider error",
    can_resume: false,
    created_at: "2026-10-01",
    unknown_cost: true,
  };
  const transport = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) =>
      Response.json(
        String(input).endsWith("/sessions")
          ? { sessions: [session], configured: true }
          : { session, results: [], calls: [] },
      ),
    );
  await act(async () => {
    root.render(<SearchPage onOpen={() => {}} onBack={() => {}} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(container.querySelector('.status-note[data-tone="warning"]')?.textContent).toContain(
    "przeciążony",
  );
  // Zamknięte wyszukiwanie nie blokuje nowego — komunikat mówi, jak zacząć od nowa.
  expect(container.textContent).toContain("Tego wyszukiwania nie da się dokończyć. Nowe wyszukiwanie uruchomisz przyciskiem „Szukaj produktów”.");
  expect(container.textContent).not.toContain("Rozpoczynanie etapu od nowa jest zablokowane");
  for (const hidden of ["HTTP", "502", "Our servers", "provider error"])
    expect(container.textContent).not.toContain(hidden);
  expect(transport.mock.calls.every(([, init]) => init?.method === "GET")).toBe(
    true,
  );
});
it.each([true,false])('shows a normal partial search without a failure notice, resumable=%s',async(canResume)=>{
 const session={id:'search1',status:'partial',error:null,message:'Zapisano 5 produktów. Osiągnięto limit kroków.',can_resume:canResume,resume_reason:canResume?null:'Sesja wykorzystała limit kroków.',created_at:'2026-10-06',budget_units:500,used_units:7,reserved_units:90,target:10};
 const transport=vi.spyOn(globalThis,'fetch').mockImplementation(async(input)=>Response.json(String(input).endsWith('/sessions')?{sessions:[session],configured:true}:{session,results:[],calls:[]}));
 await act(async()=>{root.render(<SearchPage onOpen={()=>{}} onBack={()=>{}}/>);await new Promise(resolve=>setTimeout(resolve,0));});
 expect(container.querySelector('.status-note[data-tone="warning"]')).toBeNull();expect(container.textContent).toContain(session.message);expect(container.textContent).not.toContain('Nie udało się dokończyć pracy');
 expect(!!button('Wznów wyszukiwanie')).toBe(canResume);
 expect(transport.mock.calls.every(([,init])=>init?.method==='GET')).toBe(true);
});
it('shows an actual failure even when five products were saved',async()=>{
 const session={id:'search1',status:'partial',error:'GetHookd HTTP 502',message:'GetHookd HTTP 502',can_resume:false,resume_reason:'Nieznany koszt',created_at:'2026-10-06',budget_units:500,used_units:7,target:10};
 vi.spyOn(globalThis,'fetch').mockImplementation(async(input)=>Response.json(String(input).endsWith('/sessions')?{sessions:[session],configured:true}:{session,results:[],calls:[]}));
 await act(async()=>{root.render(<SearchPage onOpen={()=>{}} onBack={()=>{}}/>);await new Promise(resolve=>setTimeout(resolve,0));});
 expect(container.querySelector('.status-note[data-tone="warning"]')).toBeTruthy();
});
