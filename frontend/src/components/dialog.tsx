import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

const FOCUSABLE = 'a[href], button:not([disabled]), select:not([disabled]), textarea:not([disabled]), input:not([disabled]), summary, video[controls], [tabindex]:not([tabindex="-1"])';
/** Elementy, na które Tab może przejść: bez treści zwiniętych sekcji (summary zostaje). */
const focusable = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>(FOCUSABLE)]
  .filter(el => !el.closest("[inert]") && !(el.tagName !== "SUMMARY" && el.closest("details:not([open])")));

/**
 * Okno szczegółów nad panelem: treść na żądanie
 * bez przesuwania galerii. Jak okno potwierdzenia (lib/confirm.ts): tło nieaktywne (inert), Esc, „Zamknij” i kliknięcie w tło
 * zamykają, Tab krąży w oknie, fokus wraca do przycisku, który je otworzył. Okno mieści się w ekranie — przewija się jego treść.
 * Potwierdzenie zlecenia otwarte z wnętrza leży nad nim i samo obsługuje klawisze.
 */
export function Dialog({ title, meta, onClose, children, footer, className = "" }: {
  title: ReactNode; meta?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const id = useId();
  useEffect(() => {
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = document.getElementById("root");
    const wasInert = root?.hasAttribute("inert") ?? false;
    if (root && !wasInert) root.setAttribute("inert", "");
    box.current?.focus();
    const key = (event: KeyboardEvent) => {
      // Potwierdzenie zlecenia nad oknem obsłużyło już klawisz (zamyka siebie, nie to okno).
      if (event.defaultPrevented || document.querySelector(".app-confirm") || !box.current) return;
      if (event.key === "Escape") { event.preventDefault(); close.current(); return; }
      if (event.key !== "Tab") return;
      const items = focusable(box.current);
      if (!items.length) { event.preventDefault(); return; }
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = event.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at === -1 || at === items.length - 1 ? 0 : at + 1);
      event.preventDefault(); items[next].focus();
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      if (root && !wasInert) root.removeAttribute("inert");
      if (returnTo?.isConnected) returnTo.focus();
    };
  }, []);
  return createPortal(
    <div className="app-dialog" onMouseDown={event => { if (event.target === event.currentTarget) close.current(); }}>
      <div ref={box} className={`app-dialog-box ${className}`} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} tabIndex={-1}>
        <header className="app-dialog-head">
          <div><h2 id={`${id}-title`}>{title}</h2>{meta && <p>{meta}</p>}</div>
          <button type="button" className="app-dialog-close" aria-label="Zamknij" title="Zamknij (Esc)" onClick={() => close.current()}><X size={18} aria-hidden /></button>
        </header>
        <div className="app-dialog-body">{children}</div>
        {footer && <footer className="app-dialog-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
