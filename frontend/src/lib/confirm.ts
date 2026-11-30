// Potwierdzenie w panelu zamiast window.confirm (we wbudowanej przeglądarce aplikacji
// systemowe okienko się nie pokazuje, confirm() zwraca false i kliknięcie po cichu nic nie robiło).
// Potwierdzenie zleceń: tytuł z czasownikiem, krótkie fakty
// (co powstanie, co zostaje, czas, zakres, koszt) i przycisk z czasownikiem. Jedno okno naraz: drugie kliknięcie w czasie,
// gdy okno jest otwarte, nic nie zleca; tło jest nieaktywne (inert), Esc i „Anuluj” zamykają bez zlecenia, fokus wraca do przycisku.
export type ConfirmFact = [label: string, value: string];
export type ConfirmOptions = {
  title: string;
  /** Jedno zdanie pod tytułem (opcjonalnie). */
  body?: string;
  facts?: ConfirmFact[];
  ok: string;
  cancel?: string;
};
let open: { back: HTMLElement; close: (value: boolean) => void } | null = null;
const focusable = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("button:not([disabled])")];

export function askConfirm(message: string | ConfirmOptions, ok = "Tak", cancel = "Anuluj"): Promise<boolean> {
  // Okno usunięte z zewnątrz (np. przy odmontowaniu w testach) nie blokuje kolejnych.
  if (open && !open.back.isConnected) open.close(false);
  if (open) return Promise.resolve(false);
  const spec: ConfirmOptions = typeof message === "string" ? { title: "", body: message, ok, cancel } : message;
  return new Promise(resolve => {
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = document.getElementById("root");
    const wasInert = root?.hasAttribute("inert") ?? false;
    const back = document.createElement("div");
    back.className = "app-confirm";
    const box = document.createElement("div");
    box.className = "app-confirm-box";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.tabIndex = -1;
    const id = `app-confirm-${Math.random().toString(36).slice(2, 9)}`;
    if (spec.title) {
      const title = document.createElement("h2");
      title.className = "app-confirm-title"; title.id = `${id}-title`; title.textContent = spec.title;
      box.setAttribute("aria-labelledby", title.id); box.append(title);
    }
    if (spec.body) {
      const text = document.createElement("p");
      text.id = `${id}-body`; text.textContent = spec.body;
      box.setAttribute(spec.title ? "aria-describedby" : "aria-labelledby", text.id); box.append(text);
    }
    if (spec.facts?.length) {
      const list = document.createElement("dl");
      list.className = "app-confirm-facts";
      for (const [label, value] of spec.facts) {
        const row = document.createElement("div");
        const dt = document.createElement("dt"); dt.textContent = label;
        const dd = document.createElement("dd"); dd.textContent = value;
        row.append(dt, dd); list.append(row);
      }
      if (!spec.body && spec.title) { list.id = `${id}-body`; box.setAttribute("aria-describedby", list.id); }
      box.append(list);
    }
    const row = document.createElement("div");
    row.className = "app-confirm-actions";
    const no = document.createElement("button");
    no.type = "button"; no.className = "app-confirm-no"; no.textContent = spec.cancel ?? "Anuluj";
    const yes = document.createElement("button");
    yes.type = "button"; yes.className = "app-confirm-yes"; yes.textContent = spec.ok;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); done(false); return; }
      if (e.key !== "Tab") return;
      // Fokus zostaje w oknie: Tab i Shift+Tab krążą po przyciskach.
      const items = focusable(box); if (!items.length) return;
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at === -1 || at === items.length - 1 ? 0 : at + 1);
      e.preventDefault(); items[next].focus();
    };
    const done = (value: boolean) => {
      if (open?.back !== back) return;
      open = null;
      back.remove(); document.removeEventListener("keydown", key, true);
      if (root && !wasInert) root.removeAttribute("inert");
      resolve(value);
      if (returnTo?.isConnected) returnTo.focus();
    };
    no.onclick = () => done(false);
    // Drugie kliknięcie podwójnego kliknięcia (detail > 1) w przycisk, który otworzył okno, nie jest zgodą.
    yes.onclick = e => { if (e.detail > 1) return; done(true); };
    back.onclick = e => { if (e.target === back) done(false); };
    document.addEventListener("keydown", key, true);
    row.append(no, yes); box.append(row); back.append(box); document.body.append(back);
    if (root && !wasInert) root.setAttribute("inert", "");
    open = { back, close: done };
    // Zlecenie (okno z tytułem) nie zatwierdza się samym Enterem: fokus na oknie, przycisk wybiera się Tabem albo myszą.
    if (spec.title) box.focus(); else yes.focus();
  });
}
