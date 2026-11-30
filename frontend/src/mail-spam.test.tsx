// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StoreInbox } from "./components/mail";

// Folder „Spam” w Poczcie: filtr AI chowa spam, „To nie spam” przywraca, „To spam” przenosi.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const flush = async () => { await act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); }); };
const click = async (el: Element | null | undefined) => { await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith(label));
const base = { recipient: "kontakt@aksamitka.example", domain: "aksamitka.example", direction: "in", state: "received", created_at: "2026-11-07T10:00:00Z", contact_email: "kontakt@aksamitka.example", attachments: [] };
const question = { ...base, id: "m1", subject: "Kiedy dostawa?", sender: "anna@example.com", body: "Ile trwa dostawa?", spam_state: "clean", spam_by: "ai" };
const seo = { ...base, id: "m2", subject: "Submit aksamitka.example to Search Engines", sender: "domains@seo-submit.example", body: "Cheap SEO", html: "<p>Cheap SEO</p>", spam_state: "spam", spam_by: "ai", spam_reason: "Oferta zgłoszenia strony do wyszukiwarek" };
function serve() {
  return vi.fn(async (body: any) => {
    if (body.action === "inbox_list") return body.folder === "spam" ? { messages: [seo], products: [], counts: { inbox: 1, spam: 1 } } : { messages: [question], products: [], counts: { inbox: 1, spam: 1 } };
    if (body.action === "inbox_read") return { message: body.message_id === "m2" ? seo : question };
    if (body.action === "inbox_spam") return { message: { id: body.message_id, spam_state: body.spam ? "spam" : "clean", spam_by: "operator" } };
    return {};
  });
}

it("Poczta: przełącznik Skrzynka / Spam z liczbami, spam z powodem, jako sam tekst, bez odpowiedzi i z „To nie spam”", async () => {
  const call = serve();
  await act(async () => { root.render(<StoreInbox call={call} />); });
  await flush();
  expect(call).toHaveBeenCalledWith({ action: "inbox_list" });
  expect([...host.querySelectorAll(".mail-folders button")].map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([["Skrzynka1", "true"], ["Spam1", "false"]]);
  expect(host.querySelector(".mail-list")!.textContent).toContain("Kiedy dostawa?");
  await click(button("Spam"));
  expect(call).toHaveBeenLastCalledWith({ action: "inbox_list", folder: "spam" });
  expect(host.querySelector(".mail-list")!.textContent).toContain("Oferta zgłoszenia strony do wyszukiwarek");
  expect(host.textContent).toContain("Nic nie jest kasowane");
  await click(host.querySelector(".mail-list button"));
  // Spam domyślnie jako sam tekst (bez obrazków nadawcy) i bez pola odpowiedzi.
  expect(host.querySelector(".pane-main .mail-html")).toBeNull();
  expect(host.querySelector(".pane-main .mail-body")!.textContent).toBe("Cheap SEO");
  expect(host.querySelector(".pane-main textarea")).toBeNull();
  expect(host.querySelector(".pane-main .status-note")!.textContent).toContain("Filtr uznał to za spam: Oferta zgłoszenia strony do wyszukiwarek");
  await click(button("To nie spam"));
  expect(call).toHaveBeenCalledWith({ action: "inbox_spam", message_id: "m2", spam: false });
  expect(host.textContent).toContain("Przywrócono do skrzynki");
  expect(host.querySelector(".pane-main")!.textContent).toContain("Wybierz wiadomość z listy.");
});

it("Poczta: „To spam” przy zwykłej wiadomości; potwierdzenie zamówienia i bez spamu — bez przycisku i bez przełącznika", async () => {
  const call = serve();
  await act(async () => { root.render(<StoreInbox call={call} />); });
  await flush();
  await click(host.querySelector(".mail-list button"));
  expect(host.querySelector(".pane-main textarea")).not.toBeNull();
  await click(button("To spam"));
  expect(call).toHaveBeenCalledWith({ action: "inbox_spam", message_id: "m1", spam: true });
  expect(host.textContent).toContain("Przeniesiono do spamu");
  expect([...host.querySelectorAll(".mail-folders button")].map((b) => b.textContent)).toEqual(["Skrzynka0", "Spam2"]);

  await act(async () => root.unmount());
  root = createRoot(host);
  const confirmation = { ...base, id: "m3", subject: "Zamówienie przyjęte", sender: "kontakt@aksamitka.example", body: "Dziękujemy", verified_order_id: "o1", spam_state: null };
  const plain = vi.fn(async (body: any) => body.action === "inbox_list" ? { messages: [confirmation], products: [], counts: { inbox: 1, spam: 0 } } : { message: confirmation });
  await act(async () => { root.render(<StoreInbox call={plain} />); });
  await flush();
  expect(host.querySelector(".mail-folders")).toBeNull();
  await click(host.querySelector(".mail-list button"));
  expect(button("To spam")).toBeUndefined();
});
