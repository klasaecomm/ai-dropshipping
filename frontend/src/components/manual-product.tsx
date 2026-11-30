import { useState } from "react";
import { Loader2, Plus, X } from "lucide-react";
import { Button } from "./ui/button";
import { errorText } from "../lib/api";
import { confirmGeneration, TIME } from "../lib/generation";

// „Dodaj własny produkt”: zdjęcia produktu albo link do AliExpress, opcjonalnie konkurencja (nazwa marki, jej sklep albo
// profil — serwer sam rozpozna, co to jest). Produkt trafia na listę i przechodzi te same etapy; resztę konkurenta uzupełnia
// się w zakładkach Konkurencja.
export function ManualProductForm({ onCreated, onClose }: { onCreated: (id: string) => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    form.delete("photos");
    for (const file of files) form.append("photos", file);
    if (!String(form.get("name") ?? "").trim()) return setError("Podaj nazwę produktu.");
    if (!files.length && !String(form.get("aliexpress_url") ?? "").trim()) return setError("Dodaj zdjęcie produktu albo link do AliExpress.");
    // Dodanie od razu zleca pracę: z linku — oferta AliExpress, ze zdjęć albo wskazówki — szukanie konkurencji.
    const link = !!String(form.get("aliexpress_url") ?? "").trim();
    const competitor = files.length > 0 || !!String(form.get("brand_query") ?? "").trim();
    if (busy || !(await confirmGeneration({ title: `Dodać produkt „${String(form.get("name")).trim()}”?`,
      creates: ["Produkt na liście", link && "pobranie oferty AliExpress i sprawdzenie dostawcy", competitor && "szukanie konkurencji (marka, sklep, rolki)"].filter(Boolean).join(", ") + ".",
      keeps: "Research, marka, reklamy i sklep ruszą dopiero na Twoje polecenie.", time: [link && `dostawca ${TIME.supplierLink.replace("zwykle ", "")}`, competitor && `konkurencja ${TIME.competitor.replace("zwykle ", "")}`].filter(Boolean).join(", ") || TIME.depends,
      ok: "Dodaj produkt" }))) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/products/manual", { method: "POST", body: form, credentials: "same-origin" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Błąd ${response.status}`);
      onCreated(body.id);
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return <form className="manual-product" onSubmit={event => void submit(event)} aria-label="Dodaj własny produkt">
    <header><h2>Dodaj własny produkt</h2><button type="button" className="manual-close" aria-label="Zamknij" onClick={onClose}><X size={18} /></button></header>
    <label>Nazwa produktu<input name="name" required maxLength={120} placeholder="Np. Lampka nocna z czujnikiem ruchu" /></label>
    <label>Zdjęcia produktu
      <input name="photos" type="file" accept="image/png,image/jpeg,image/webp" multiple onChange={event => setFiles([...(event.target.files ?? [])].slice(0, 6))} />
      <span className="manual-hint">{files.length ? `Wybrano ${files.length} ${files.length === 1 ? "zdjęcie" : "zdjęć"}.` : "PNG, JPEG albo WebP, najwyżej 6."}</span>
    </label>
    <label>Link do AliExpress<input name="aliexpress_url" type="url" placeholder="https://www.aliexpress.com/item/…" /></label>
    <p className="manual-hint">Wystarczy zdjęcie (także screen z Instagrama albo TikToka) albo link.</p>
    <label>Konkurencja (opcjonalnie)<input name="brand_query" maxLength={200} placeholder="Nazwa marki, adres sklepu albo profil (@konto)" /></label>
    <label>Jaki problem rozwiązuje (opcjonalnie)<textarea name="description" rows={2} maxLength={1500} placeholder="Jedno, dwa zdania" /></label>
    {error && <p className="manual-error" role="alert">{error}</p>}
    <div className="flex gap-3"><Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Dodaj produkt</Button><Button type="button" variant="outline" onClick={onClose}>Anuluj</Button></div>
  </form>;
}
