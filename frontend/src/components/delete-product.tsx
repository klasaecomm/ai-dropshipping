import { useState } from "react";
import { Loader2, Trash2, Undo2 } from "lucide-react";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";
import { api, errorText } from "../lib/api";

// „Usuń produkt” z powodem. Produkt znika z listy i wyników
// wyszukiwania, ale zostaje w „Usunięte” z uzasadnieniem i da się go przywrócić.
const REASONS = ["Słaby popyt, mało reklam", "Za niska marża", "Brak dobrego dostawcy", "Za duża konkurencja", "Inny produkt niż w reklamie", "Duplikat innego produktu", "Nie pasuje do naszej oferty"];

export function DeleteProduct({ productId, productName, onDone, size = "sm" }: { productId: string; productName: string; onDone: () => void; size?: "sm" | "default" }) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Trwa praca nad produktem: mówimy wprost, co trwa, i dajemy „Zatrzymaj pracę i usuń”.
  const [working, setWorking] = useState("");
  const confirm = async (stop = false) => {
    setBusy(true); setError("");
    try { await api(`/api/products/${productId}/delete`, { reason: [...chosen, text.trim()].filter(Boolean).join(". "), ...(stop ? { stop: true } : {}) }); setOpen(false); setWorking(""); onDone(); }
    catch (e) { const raw = e instanceof Error ? e.message : ""; if (raw.startsWith("Trwa praca nad tym produktem")) setWorking(raw); else setError(errorText(e)); }
    finally { setBusy(false); }
  };
  if (!open) return <Button size={size} variant="ghost" className="delete-product-open" onClick={() => setOpen(true)}><Trash2 /> Usuń</Button>;
  return <div className="delete-product" role="dialog" aria-label={`Usuń produkt ${productName}`}>
    <strong>Usunąć „{productName}”?</strong>
    <p className="manual-hint">Produkt zniknie z listy i z propozycji wyszukiwania. Znajdziesz go w filtrze „Usunięte” i możesz go przywrócić.</p>
    <span className="delete-product-label">Dlaczego usuwasz?</span>
    <div className="delete-product-reasons">{REASONS.map(reason =>
      <button key={reason} type="button" aria-pressed={chosen.includes(reason)} onClick={() => setChosen(c => c.includes(reason) ? c.filter(x => x !== reason) : [...c, reason])}>{reason}</button>)}</div>
    <Textarea aria-label="Uzasadnienie" rows={2} maxLength={800} value={text} onChange={e => setText(e.target.value)} placeholder="Uzasadnienie własnymi słowami (opcjonalnie)" />
    {error && <p className="manual-error" role="alert">{error}</p>}
    {working && <p className="manual-error" role="alert">{working} Trwająca płatna operacja zostanie rozliczona, kolejnych nie będzie.</p>}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="destructive" disabled={busy} onClick={() => void confirm(!!working)}>{busy ? <Loader2 className="animate-spin" /> : <Trash2 />} {working ? "Zatrzymaj pracę i usuń" : "Usuń produkt"}</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => { setOpen(false); setError(""); setWorking(""); }}>Anuluj</Button>
    </div>
  </div>;
}

export function RestoreProduct({ productId, onDone }: { productId: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <>
    <Button size="sm" variant="outline" disabled={busy} onClick={() => { setBusy(true); setError(""); void api(`/api/products/${productId}/restore`, {}).then(onDone, e => setError(errorText(e))).finally(() => setBusy(false)); }}>
      {busy ? <Loader2 className="animate-spin" /> : <Undo2 />} Przywróć</Button>
    {error && <p className="manual-error" role="alert">{error}</p>}
  </>;
}

export const deletedLabel = (deletedAt: string, reason?: string | null) =>
  `Usunięty ${new Date(deletedAt).toLocaleDateString("pl-PL")}${reason ? ` — powód: ${reason}` : " — bez podanego powodu"}`;
