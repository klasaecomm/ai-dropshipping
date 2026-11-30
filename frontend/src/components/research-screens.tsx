import { useCallback, useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { api, errorText, fileUrl, requestId, thumbUrl } from "../lib/api";
import { usePolling } from "../lib/poll";

type Scan = { rodzaj: string; streszczenie: string; cytaty: { tekst: string; tlumaczenie: string }[]; bole: string[]; pragnienia: string[]; fakty: string[]; jezyk_klientow: string[] };
export type ResearchScreen = { id: string; created_at: string; note: string; scan: Scan | null };
const IMAGE = /^image\/(png|jpeg|webp)$/;
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);

/**
 * Screeny do researchu (własny research, opinie klientów, ciekawe fakty): AI je czyta i bierze pod uwagę przy angle'ach
 * i grafikach. Wklejenie (Cmd+V), przeciągnięcie albo wybór plików.
 */
export function ResearchScreens({ productId, onAdded }: { productId: string; onAdded?: () => void }) {
  const [screens, setScreens] = useState<ResearchScreen[] | null>(null);
  // Wklejony screen przełącza Research na „Twoje materiały”, żeby było widać wgrywanie i odczyt.
  const added = useRef(onAdded);
  added.current = onAdded;
  // Trwające zlecenie Własne (czytanie screenów albo inne) — postęp widać tutaj.
  const [active, setActive] = useState<{ job: string; message: string } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { const r = await api<{ screens: ResearchScreen[]; active?: { job: string; message: string } | null }>(`/api/products/${productId}/own/research-screens`); setScreens(r.screens); setActive(r.active ?? null); }
    catch (e) { setError(errorText(e)); }
  }, [productId]);
  useEffect(() => { void load(); }, [load]);
  // Póki AI czyta, odświeżamy listę — odczyt pojawia się pod screenem sam.
  const unread = screens?.filter(s => !s.scan).length ?? 0;
  const reading = active?.job === "screens";
  usePolling(load, unread || active ? 5_000 : null, productId);
  /** Czytanie: nieprzeczytanych, wszystkich od nowa albo wskazanych — także po zatrzymanym czytaniu. */
  const read = async (o: { again?: boolean; ids?: string[] } = {}) => {
    const own = { job: "screens", ...(o.again ? { again: true } : {}), ...(o.ids ? { ids: o.ids } : {}) };
    const key = `own:${productId}:screens:${Date.now()}`;
    setInfo(""); setError("");
    try { await api(`/api/products/${productId}/stages/own/start`, { request_id: requestId(key), own }); sessionStorage.removeItem(key); setInfo(o.again || o.ids ? "AI czyta od nowa — odczyt pojawi się pod screenami za chwilę." : "AI czyta screeny — odczyt pojawi się pod nimi za chwilę."); await load(); }
    catch (e) { setInfo(`Screeny są zapisane. AI przeczyta je, gdy będzie można — ${errorText(e)}`); }
  };
  const send = useCallback(async (files: File[]) => {
    const images = files.filter(f => IMAGE.test(f.type));
    if (!images.length) { setError("Wklej albo wybierz screen (PNG, JPEG albo WebP)."); return; }
    added.current?.();
    setBusy(true); setError(""); setInfo("");
    try {
      for (const file of images) {
        const form = new FormData();
        form.append("file", file, file.name || "screen.png");
        form.append("note", note.trim());
        const response = await fetch(`/api/products/${productId}/own/research-screens`, { method: "POST", body: form, credentials: "same-origin" });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : response.status === 413 ? "Screen jest za duży." : `Błąd ${response.status}`);
      }
      setNote(""); await load(); await read();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }, [note, productId, load]);
  // Cmd+V w dowolnym miejscu zakładki Research (poza polami tekstowymi) wkleja screen.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])].filter(f => IMAGE.test(f.type));
      if (!files.length) return;
      event.preventDefault(); void send(files);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [send]);
  const remove = async (id: string) => {
    setError("");
    try { await api(`/api/products/${productId}/own/research-screens/${id}/delete`, {}); await load(); }
    catch (e) { setError(errorText(e)); }
  };
  return <section className="brand-names" aria-label="Twoje materiały do researchu">
    <h4>Twoje materiały do researchu</h4>
    <p className="text-sm text-muted-foreground">Opinie klientów, fakty, Twój research — wklej (Cmd+V), przeciągnij albo dodaj. AI uwzględni je w kreacjach.</p>
    <div className="own-panel" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void send([...e.dataTransfer.files]); }}>
      {/* Pole jak inne pola panelu: zaokrąglone, fokus to delikatny pierścień. */}
      <Input className="h-10 px-3 text-sm" aria-label="Co to za screen" value={note} maxLength={300} onChange={e => setNote(e.target.value)} placeholder="Opcjonalnie: co to jest, np. „opinie klientów z Amazona”" />
      <label className="inline-flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={busy} asChild><span>{busy ? <Loader2 className="animate-spin" /> : <ImagePlus />} Dodaj screeny</span></Button>
        <input type="file" accept="image/png,image/jpeg,image/webp" multiple hidden disabled={busy} onChange={e => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void send(files); }} />
      </label>
    </div>
    {active ? <p className="text-sm" role="status"><Loader2 className="animate-spin inline" size={14} /> {reading ? `AI czyta screeny — ${active.message || "zaczyna"}` : `Trwa inne zlecenie we Własnych (${active.message || "w kolejce"}). Screeny przeczytasz, gdy się skończy.`}</p>
      : screens && screens.length > 0 && <div className="flex flex-wrap gap-2">
        {unread > 0 && <Button size="sm" disabled={busy} onClick={() => void read()}>Przeczytaj nieprzeczytane ({unread})</Button>}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void read({ again: true })}>Przeczytaj wszystkie od nowa</Button>
      </div>}
    {info && !active && <p className="text-sm" role="status">{info}</p>}
    {error && <p className="manual-error" role="alert">{error}</p>}
    {screens && screens.length > 0 && <div className="brand-options">{screens.map(screen => <article key={screen.id} className="brand-option">
      <a href={fileUrl(`/api/assets/${screen.id}`)} target="_blank" rel="noreferrer"><img src={thumbUrl(`/api/assets/${screen.id}`, 640)} alt={screen.note || "Screen do researchu"} style={{ maxHeight: 180, width: "100%", objectFit: "contain" }} /></a>
      {screen.note && <strong className="text-sm">{screen.note}</strong>}
      {screen.scan ? <>
        <p className="text-sm"><b>{screen.scan.rodzaj}:</b> {screen.scan.streszczenie}</p>
        <details><summary className="text-sm">Co AI odczytało</summary>
          {screen.scan.cytaty?.length > 0 && <ul className="text-sm">{screen.scan.cytaty.map((q, i) => <li key={i}>„{q.tekst}”{q.tlumaczenie && q.tlumaczenie !== q.tekst ? ` — ${q.tlumaczenie}` : ""}</li>)}</ul>}
          {([["Bóle", screen.scan.bole], ["Pragnienia", screen.scan.pragnienia], ["Fakty", screen.scan.fakty], ["Język klientów", screen.scan.jezyk_klientow]] as const).filter(([, v]) => list(v).length).map(([label, v]) =>
            <p key={label} className="text-sm"><b>{label}:</b> {list(v).join("; ")}</p>)}
        </details>
      </> : <p className="text-sm text-muted-foreground">AI jeszcze nie przeczytało tego screena.</p>}
      <div className="flex flex-wrap gap-2">
        {!active && <Button size="sm" variant="ghost" onClick={() => void read({ ids: [screen.id] })}>{screen.scan ? "Przeczytaj ponownie" : "Przeczytaj teraz"}</Button>}
        <Button size="sm" variant="ghost" onClick={() => void remove(screen.id)}><Trash2 /> Usuń</Button>
      </div>
    </article>)}</div>}
  </section>;
}
