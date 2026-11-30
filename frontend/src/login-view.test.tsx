// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LoginPage } from "./components/login-view";
import { AttentionPage } from "./components/attention";
import type { AccountsData, AttentionData, AttentionItem } from "./lib/commerce";

// Logowanie konta przez agenta: formularz w panelu → „Loguję…” z krokiem agenta → pytanie o kod → „Zalogowane”; błąd
// z „Spróbuj ponownie”; „Ktoś właśnie loguje…”; „Konta” w „Wymaga uwagi”.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); window.location.hash = "#/login/aliexpress"; });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
// Odczyt od razu (jak po powrocie do karty), bez czekania na rytm odpytywania.
const reread = async () => { await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await flush(); }); };
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text)!;
const type = (el: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
const ID = "6b0f8a52-1111-4d4d-8888-000000000001", ID2 = "6b0f8a52-1111-4d4d-8888-000000000002", Q = "6b0f8a52-1111-4d4d-8888-0000000000aa";
const page = (o: Record<string, unknown> = {}) => ({ service: "aliexpress", label: "AliExpress", account: null, hint: null, password: false, google: true, enabled: true, login: null, busy: null, ...o });
const run = (o: Record<string, unknown> = {}) => ({ id: ID, service: "aliexpress", state: "running", outcome: null, account: null, progress: null, queued: false, question: null, error: null,
  started_at: new Date().toISOString(), finished_at: null, ...o });

it("AliExpress: samo „Zaloguj przez Google” → „Loguję…” z krokiem agenta → adres Gmail → kod z polem one-time-code → „Zalogowane” i powrót", async () => {
  const posts: { url: string; body: any }[] = [];
  let server: any = page();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const u = String(url), body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (init?.method === "POST") posts.push({ url: u, body });
    if (u === "/api/logins") { server = page({ login: run() }); return Response.json(run(), { status: 201 }); }
    if (u === `/api/logins/${ID}/answer`) { server = page({ login: run({ progress: "Przekazuję odpowiedź agentowi" }) }); return Response.json(server.login); }
    return Response.json(server);
  });
  await act(async () => { root.render(<LoginPage service="aliexpress" />); await flush(); });
  expect(host.querySelector("h2")!.textContent).toBe("AliExpress");
  // Konto AliExpress logowane przez Google: żadnych pól, sam przycisk.
  expect(host.querySelector("input")).toBeNull();
  expect(host.textContent).toContain("Agent zaloguje AliExpress przez Twoje konto Google");
  expect(button("Zaloguj przez Google").disabled).toBe(false);
  await act(async () => { button("Zaloguj przez Google").click(); await flush(); });
  expect(posts[0]).toEqual({ url: "/api/logins", body: { service: "aliexpress" } });
  expect(host.textContent).toContain("Loguję…");
  expect(host.textContent).toContain("Uruchamiam agenta");
  expect(host.textContent).toContain("Możesz zamknąć tę stronę — logowanie trwa dalej");
  // Google pyta o adres: zwykłe pole tekstowe (podpowiedź adresu), odpowiedź idzie do agenta.
  server = page({ login: run({ progress: "Wybieram konto Google", question: { id: "6b0f8a52-1111-4d4d-8888-0000000000bb", rodzaj: "tekst", pytanie: "Podaj adres Gmail, którym logujesz się do AliExpress", opcje: [] } }) });
  await reread();
  const mail = host.querySelector<HTMLInputElement>("#account-login-answer")!;
  expect([mail.type, mail.getAttribute("autocomplete"), mail.getAttribute("inputmode")]).toEqual(["text", "username", "email"]);
  expect(host.querySelector("label[for=account-login-answer]")!.textContent).toBe("Odpowiedź");
  await act(async () => { type(mail, "anna.nowak@example.com"); await flush(); });
  await act(async () => { button("Wyślij").click(); await flush(); });
  expect(posts.at(-1)).toEqual({ url: `/api/logins/${ID}/answer`, body: { pytanie: "6b0f8a52-1111-4d4d-8888-0000000000bb", odpowiedz: "anna.nowak@example.com" } });
  // Krok agenta (postep), potem pytanie o kod.
  server = page({ login: run({ progress: "AliExpress wysłał kod na j***@x.pl" }) });
  await reread();
  expect(host.querySelector('[role="status"]')!.textContent).toContain("AliExpress wysłał kod na j***@x.pl");
  server = page({ login: run({ progress: "AliExpress wysłał kod na j***@x.pl", question: { id: Q, rodzaj: "kod", pytanie: "AliExpress wysłał kod na j***@x.pl. Wpisz go.", opcje: [] } }) });
  await reread();
  expect(host.textContent).toContain("AliExpress wysłał kod na j***@x.pl. Wpisz go.");
  const code = host.querySelector<HTMLInputElement>("#account-login-answer")!;
  expect([code.getAttribute("autocomplete"), code.getAttribute("inputmode"), document.activeElement === code]).toEqual(["one-time-code", "numeric", true]);
  expect(button("Wyślij").disabled).toBe(true);
  await act(async () => { type(code, "482913"); await flush(); });
  await act(async () => { button("Wyślij").click(); await flush(); });
  expect(posts.at(-1)).toEqual({ url: `/api/logins/${ID}/answer`, body: { pytanie: Q, odpowiedz: "482913" } });
  expect(host.textContent).toContain("Przekazuję odpowiedź agentowi");
  // Zalogowane: konto z wyniku agenta, po chwili powrót.
  server = page({ login: run({ state: "done", outcome: "zalogowane", account: "Anna Nowak", finished_at: new Date().toISOString() }) });
  await reread();
  expect(host.querySelector('.status-note[data-tone="success"]')!.textContent).toContain("Zalogowane — Anna Nowak");
  expect(host.textContent).toContain("Sprawdzam logowanie — wstrzymane zadania ruszą same.");
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  Object.defineProperty(window.history, "length", { value: 2, configurable: true });
  await act(async () => { await new Promise((r) => setTimeout(r, 1600)); });
  expect(back).toHaveBeenCalled();
});

it("Facebook: login i hasło w jednym formularzu, złe dane z „Spróbuj ponownie”, potwierdzenie właściciela telefonu i „Anuluj”", async () => {
  const posts: { url: string; body: any }[] = [];
  const fb = (o: Record<string, unknown> = {}) => page({ service: "facebook", label: "Facebook", account: "Jan Kowalski", hint: null, password: true, google: false, ...o });
  let server: any = fb();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const u = String(url), body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (init?.method === "POST") posts.push({ url: u, body });
    if (u === "/api/logins") { server = fb({ login: run({ service: "facebook", state: "failed", outcome: "zle_dane", error: "Facebook nie przyjął loginu albo hasła. Sprawdź je i spróbuj ponownie." }) }); return Response.json(server.login, { status: 201 }); }
    if (u === `/api/logins/${ID2}/answer`) { server = fb({ login: run({ id: ID2, service: "facebook" }) }); return Response.json(server.login); }
    if (u === `/api/logins/${ID2}/cancel`) { server = fb({ login: run({ id: ID2, service: "facebook", state: "cancelled", error: "Logowanie anulowane." }) }); return Response.json(server.login); }
    return Response.json(server);
  });
  await act(async () => { root.render(<LoginPage service="facebook" />); await flush(); });
  expect(host.querySelector("h2")!.textContent).toBe("FacebookJan Kowalski");
  expect(host.textContent).toContain("zrobi to właściciel telefonu (Jan Kowalski)");
  const name = host.querySelector<HTMLInputElement>("#account-login-name")!, password = host.querySelector<HTMLInputElement>("#account-login-password")!;
  expect(password.getAttribute("autocomplete")).toBe("current-password");
  expect(button("Zaloguj").disabled).toBe(true);
  await act(async () => { type(name, "jan.kowalski@example.com"); type(password, "Tajne-77"); await flush(); });
  await act(async () => { button("Zaloguj").click(); await flush(); });
  expect(posts[0]).toEqual({ url: "/api/logins", body: { service: "facebook", login: "jan.kowalski@example.com", haslo: "Tajne-77" } });
  expect(host.querySelector('.status-note[data-tone="error"]')!.textContent).toContain("Login albo hasło nie pasują");
  expect(host.textContent).toContain("Facebook nie przyjął loginu albo hasła.");
  // „Spróbuj ponownie”: znów formularz z loginem, hasło już wyczyszczone.
  server = fb();
  await act(async () => { button("Spróbuj ponownie").click(); await flush(); });
  expect(host.querySelector<HTMLInputElement>("#account-login-name")!.value).toBe("jan.kowalski@example.com");
  expect(host.querySelector<HTMLInputElement>("#account-login-password")!.value).toBe("");
  // Powrót na stronę z trwającym logowaniem tej przeglądarki: pytanie o potwierdzenie w aplikacji.
  server = fb({ login: run({ id: ID2, service: "facebook", question: { id: Q, rodzaj: "potwierdzenie", pytanie: "Facebook czeka na potwierdzenie w aplikacji na telefonie iPhone.", opcje: [] } }) });
  await reread();
  expect(host.textContent).toContain("Konto należy do Jan Kowalski — potwierdza je właściciel telefonu w aplikacji Facebook.");
  await act(async () => { button("Gotowe").click(); await flush(); });
  expect(posts.at(-1)).toEqual({ url: `/api/logins/${ID2}/answer`, body: { pytanie: Q, odpowiedz: "gotowe" } });
  expect(host.textContent).toContain("Loguję…");
  await act(async () => { button("Anuluj").click(); await flush(); });
  expect(posts.at(-1)!.url).toBe(`/api/logins/${ID2}/cancel`);
  expect(host.textContent).toContain("Logowanie anulowane");
});

it("ktoś inny właśnie loguje: bez formularza, z godziną; wyłączony agent — bez formularza", async () => {
  let server: any = page({ busy: { since: "2026-11-06T12:03:00Z" } });
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(server));
  await act(async () => { root.render(<LoginPage service="aliexpress" />); await flush(); });
  expect(host.textContent).toContain("Ktoś właśnie loguje AliExpress");
  expect(host.querySelector("form")).toBeNull();
  server = page({ enabled: false });
  await reread();
  expect(host.textContent).toContain("Agent AliExpress jest wyłączony");
  expect(host.querySelector("form")).toBeNull();
});

it("„Wymaga uwagi”: link „Zaloguj” przy wylogowaniu i „Konta” — stan każdego konta, „Zaloguj” gdy trzeba, „Sprawdź teraz”", async () => {
  const item: AttentionItem = { key: "facebook:session", kind: "logout", severity: "urgent", stage: 1, title: "Facebook nie jest zalogowany",
    text: "Konto Jan Kowalski. Strony marek nie powstaną, a reklamy nowych produktów nie ruszą.", since: "2026-11-05T20:00:00Z", panel: "#/campaigns", dismissible: false, login: "facebook" };
  const data: AttentionData = { supplierUnpaid: 0, items: [item], count: 1, urgent: 1, alerts: { recipient: null, last: null } };
  const accounts = (fbState: string): AccountsData => ({ accounts: [
    { service: "facebook", label: "Facebook", account: "Jan Kowalski", state: fbState as any, checked_at: "2026-11-06T10:35:00Z", reason: null, login_needed: true, logging_in: false, can_check: true },
    { service: "instagram", label: "Instagram", account: "@konto.testowe", state: "ok", checked_at: "2026-11-05T13:15:00Z", reason: null, login_needed: false, logging_in: false, can_check: true },
    { service: "aliexpress", label: "AliExpress", account: null, state: "logged_out", checked_at: "2026-11-06T10:52:00Z", reason: null, login_needed: true, logging_in: true, can_check: true },
  ] });
  const posts: string[] = [];
  let fbState = "logged_out";
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const u = String(url);
    if (init?.method === "POST") posts.push(u);
    if (u === "/api/logins/accounts/facebook/check") { fbState = "checking"; return Response.json(accounts(fbState), { status: 202 }); }
    if (u === "/api/logins/accounts") return Response.json(accounts(fbState));
    return Response.json(data);
  });
  await act(async () => { root.render(<AttentionPage />); await flush(); });
  expect([...host.querySelectorAll(".attention-list a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Zaloguj", "#/login/facebook"]]);
  const rows = [...host.querySelectorAll(".account-row")];
  expect(rows.map((r) => [r.getAttribute("data-state"), r.querySelector("strong")!.textContent, r.querySelector(".account-name")?.textContent ?? null])).toEqual([
    ["logged_out", "Facebook", "Jan Kowalski"], ["ok", "Instagram", "@konto.testowe"], ["logged_out", "AliExpress", null]]);
  expect(rows[0].querySelector("small")!.textContent).toMatch(/^wylogowane · /);
  expect(rows[1].querySelector("small")!.textContent).toMatch(/^zalogowane · /);
  expect(rows[2].querySelector("small")!.textContent).toContain("trwa logowanie");
  expect(rows.map((r) => [...r.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]))).toEqual([
    [["Zaloguj", "#/login/facebook"]], [], [["Otwórz logowanie", "#/login/aliexpress"]]]);
  // Logowanie AliExpress trwa — sprawdzenie poczeka; Facebook sprawdza się od razu.
  expect(rows[2].querySelector("button")!.disabled).toBe(true);
  await act(async () => { rows[0].querySelector("button")!.click(); await flush(); });
  expect(posts).toContain("/api/logins/accounts/facebook/check");
  expect(host.querySelector(".account-row")!.getAttribute("data-state")).toBe("checking");
  expect(host.querySelector(".account-row small")!.textContent).toBe("sprawdzam…");
});
