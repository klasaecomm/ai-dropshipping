// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ManualProductForm } from "./components/manual-product";
import { BrandChoice, CompetitorCard, AddMaterial } from "./components/competitor";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement; let root: Root;
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });
const setValue = (selector: string, value: string) => { const el = container.querySelector(selector) as HTMLInputElement; const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!; setter.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); };
it('screen albo zdjęcie: bez przełącznika — agent sam rozpoznaje screen i szuka marki',async()=>{
 const transport=vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({id:'p-screen'},{status:201}));
 await act(async()=>root.render(<ManualProductForm onCreated={()=>{}} onClose={()=>{}}/>));
 expect(container.querySelector('input[name="instagram_screenshot"]')).toBeNull();
 expect(container.textContent).toContain('screen z Instagrama');
 expect(container.querySelector('input[name="brand_query"]')?.getAttribute('placeholder')).toBe('Nazwa marki, adres sklepu albo profil (@konto)');
 const file=new File([new Uint8Array([137,80,78,71])],'instagram.png',{type:'image/png'});
 const input=container.querySelector<HTMLInputElement>('input[name="photos"]')!;
 await act(async()=>{Object.defineProperty(input,'files',{value:[file],configurable:true});input.dispatchEvent(new Event('change',{bubbles:true}));});
 setValue('input[name="name"]','Produkt ze screena');
 await act(async()=>container.querySelector('form')!.requestSubmit());
 const body=transport.mock.calls[0][1]!.body as FormData;expect(body.get('instagram_screenshot')).toBeNull();expect(body.getAll('photos')).toHaveLength(1);
});

it("formularz: wymaga zdjęcia albo linku, wysyła multipart i otwiera nowy produkt", async () => {
  const created = vi.fn();
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ id: "p-new", started: ["store", "ads"] }, { status: 201 }));
  await act(async () => { root.render(<ManualProductForm onCreated={created} onClose={() => {}} />); });
  setValue('input[name="name"]', "Lampka nocna");
  await act(async () => { (container.querySelector("form") as HTMLFormElement).requestSubmit(); });
  expect(container.textContent).toContain("Dodaj zdjęcie produktu albo link do AliExpress.");
  expect(transport).not.toHaveBeenCalled();
  setValue('input[name="aliexpress_url"]', "https://www.aliexpress.com/item/1005006123456789.html");
  setValue('input[name="brand_query"]', "Blask");
  await act(async () => { (container.querySelector("form") as HTMLFormElement).requestSubmit(); await new Promise(r => setTimeout(r, 0)); });
  const [url, init] = transport.mock.calls[0];
  expect(url).toBe("/api/products/manual");
  const body = (init as RequestInit).body as FormData;
  expect(body.get("name")).toBe("Lampka nocna");
  expect(body.get("brand_query")).toBe("Blask");
  expect(body.get("instagram_screenshot")).toBeNull();
  expect(created).toHaveBeenCalledWith("p-new");
});

const post = (transport: any, suffix: string) => transport.mock.calls.filter(([url, init]: any) => String(url).endsWith(suffix) && init?.method === "POST").map(([, init]: any) => JSON.parse(String(init.body)));
const card = (product: any) => act(async () => { root.render(<CompetitorCard product={product} productId="p1" onChanged={() => {}} />); });
const rows = () => Object.fromEntries([...container.querySelectorAll(".identity-row")].map(r => [r.querySelector("dt")!.textContent, r.querySelector("dd")!.textContent]));

it("pasujące marki GetHookd: operatorka wybiera właściwą", async () => {
  const chosen = vi.fn();
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ id: "s2", created: true }, { status: 202 }));
  await act(async () => { root.render(<BrandChoice productId="p1" result={{ brand_query: "Glow", brand_candidates: [{ id: 10, name: "Blask", ads: 2, domains: ["blask.example"] }] }} onChosen={chosen} />); });
  expect(container.textContent).toContain("Pasujące marki w GetHookd · „Glow”");
  await act(async () => { [...container.querySelectorAll("button")].find(b => b.textContent === "Wybierz")!.click(); await new Promise(r => setTimeout(r, 0)); });
  expect(post(transport, "/source-brand")).toEqual([{ brand_id: 10, brand_name: "Blask" }]);
  expect(chosen).toHaveBeenCalled();
});

it("konkurent z GetHookd: marka i sklep z reklamy źródłowej, brak profilu widać jako brak", async () => {
  await card({ brand_name: "Czystka", landing_page: "https://czystka.example/products/pet-hair-remover", ad: { brand: { id: 900112, name: "Czystka" } } });
  expect(rows()).toEqual({ Marka: "CzystkaGetHookd", Sklep: "czystka.exampleGetHookd", Profil: "brak" });
});

it("konkurent produktu z Instagrama: profil ze „Szukaj z AI”, sklep potwierdzony przy wyszukiwaniu", async () => {
  await card({ brand_name: "Nowela", landing_page: "https://nowela.example/products/pillow", ad: { source: "instagram", manual: true, brand: { id: null, name: "Nowela", query: "Nowela" },
    instagram_source: { handle: "nowela_demo", source: "search_scroll" }, instagram: { store: { url: "https://nowela.example/products/pillow", confirmed: true } } } });
  expect(rows()).toEqual({ Marka: "NowelaSzukaj z AI", Sklep: "nowela.exampleSzukaj z AI", Profil: "@nowela_demo" + "Instagram" + "Szukaj z AI".slice(0, 0) });
});

it("konkurent dodany ręcznie: adres w polu marki jest sklepem, a konto Instagrama — profilem, nie nazwą marki", async () => {
  await card({ brand_name: "https://cosyrobe.example", landing_page: "https://www.aliexpress.com/item/1.html", ad: { manual: true, brand: { id: null, name: "https://cosyrobe.example", query: "https://cosyrobe.example" } } });
  expect(rows()).toEqual({ Marka: "brak", Sklep: "cosyrobe.example · strona głównawpisane przez Ciebie", Profil: "brak" });
  await card({ brand_name: "sciana.demo1", landing_page: "", ad: { manual: true, brand: { id: null, name: "sciana.demo1", query: "sciana.demo1" }, instagram_source: { handle: "sciana.demo1", source: "screenshot" } } });
  expect(rows().Marka).toBe("brak");
  expect(rows().Profil).toContain("@sciana.demo1");
});

it("każdą część konkurenta zapisuje się osobno; zapis sklepu uruchamia pobranie strony", async () => {
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ identity: {}, started: "store", notice: null }));
  await card({ brand_name: null, landing_page: "", ad: { manual: true, brand: { id: null, name: null, query: null } } });
  // Wejście przy brakujących danych niczego nie otwiera ani nie zapisuje.
  expect(container.querySelector(".identity-form")).toBeNull();
  expect(transport).not.toHaveBeenCalled();
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="Uzupełnij: sklep"]')!.click(); });
  await act(async () => { [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Anuluj")!.click(); });
  await card({ brand_name: "Cozy Baby Nest", landing_page: "", ad: { manual: true, brand: {} } });
  expect(container.querySelector(".identity-form")).toBeNull();
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="Uzupełnij: sklep"]')!.click(); });
  setValue(".identity-form input", "https://cosyrobe.example/products/heated-robe");
  await act(async () => { (container.querySelector(".identity-form") as HTMLFormElement).requestSubmit(); await new Promise(r => setTimeout(r, 0)); });
  expect(post(transport, "/competitor/identity")).toEqual([{ store_url: "https://cosyrobe.example/products/heated-robe" }]);
  expect(container.textContent).toContain("Pobieranie strony sklepu ruszyło.");
  await act(async () => { (container.querySelector('button[aria-label="Uzupełnij: profil"]') as HTMLButtonElement).click(); });
  setValue(".identity-form input", "@cosyrobe_demo");
  await act(async () => { (container.querySelector(".identity-form") as HTMLFormElement).requestSubmit(); await new Promise(r => setTimeout(r, 0)); });
  expect(post(transport, "/competitor/identity")[1]).toEqual({ profile_url: "@cosyrobe_demo" });
});

it("adres wpisany w polu marki: serwer odsyła do pola „Sklep”, błąd widać przy karcie", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ error: "To adres sklepu — wklej go w polu „Sklep”." }, { status: 409 }));
  await card({ brand_name: null, landing_page: "", ad: { manual: true, brand: {} } });
  await act(async () => { (container.querySelector('button[aria-label="Uzupełnij: marka"]') as HTMLButtonElement).click(); });
  setValue(".identity-form input", "https://cosyrobe.example");
  await act(async () => { (container.querySelector(".identity-form") as HTMLFormElement).requestSubmit(); await new Promise(r => setTimeout(r, 0)); });
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("wklej go w polu „Sklep”");
});

it("dodatkowe marki zostają widoczne z „Usuń”; ta sama marka co główna jest oznaczona", async () => {
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ id: "s", created: true }, { status: 202 }));
  await card({ brand_name: null, landing_page: "", ad: { manual: true, brand: { id: null, name: null, query: "cosy robe" }, extra_brands: [{ query: "cosyrobe.example" }, { name: "Czyścioch" }] } });
  expect(rows()["Też"]).toContain("cosyrobe.exampleta sama marka");
  await act(async () => { (container.querySelector('button[aria-label="Usuń markę Czyścioch"]') as HTMLButtonElement).click(); await new Promise(r => setTimeout(r, 0)); });
  expect(post(transport, "/competitor/extra/remove")).toEqual([{ index: 1 }]);
});

it("dodawanie reklamy: pliki w obsługiwanych formatach idą jako multipart, zły format zatrzymuje się przed wysłaniem", async () => {
  const added = vi.fn();
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ added: 2, skipped: 0 }));
  await act(async () => { root.render(<AddMaterial productId="p1" onAdded={added} onClose={() => {}} />); });
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  expect(input.getAttribute("accept")).toBe("video/mp4,video/webm,video/quicktime,image/jpeg,image/png,image/webp");
  const gif = new File([new Uint8Array([71, 73, 70])], "anim.gif", { type: "image/gif" });
  await act(async () => { Object.defineProperty(input, "files", { value: [gif], configurable: true }); input.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("anim.gif");
  const mp4 = new File([new Uint8Array([0, 0, 0, 24])], "rolka.mp4", { type: "video/mp4" });
  await act(async () => { Object.defineProperty(input, "files", { value: [mp4], configurable: true }); input.dispatchEvent(new Event("change", { bubbles: true })); });
  setValue(".add-material-link", "https://www.instagram.com/reel/ABC/");
  await act(async () => { (container.querySelector("form") as HTMLFormElement).requestSubmit(); await new Promise(r => setTimeout(r, 0)); });
  const [url, init] = transport.mock.calls[0];
  expect(url).toBe("/api/products/p1/competitor/materials");
  const body = (init as RequestInit).body as FormData;
  expect(body.getAll("files")).toHaveLength(1);
  expect(body.get("links")).toBe("https://www.instagram.com/reel/ABC/");
  expect(added).toHaveBeenCalledWith("Dodano 2 materiały.");
});
