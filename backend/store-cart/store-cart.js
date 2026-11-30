/* Logika koszyka sklepu bez wyglądu — window.storeCart. Okno koszyka rysuje sklep w swoim stylu, a ten plik
   (serwowany przez sklep pod __cart/store-cart.js, ta sama domena) daje mu: pozycje (kolor + ilość, ten sam kolor łączony) zapisane
   w localStorage tej przeglądarki, osobno dla każdego sklepu (domena) i wersji (ścieżka rynku, kandydat, odbiór); kolory gotowe do
   zakupu z ./cart.json; ceny i sumę z ./offer; limity zamówienia; płatność POST ./checkout {items, attribution} z Idempotency-Key
   i przejście do Stripe (linia na kolor); zdarzenie zmiany „storecart:change”. Serwer nie trzyma stanu koszyka.
   Użycie: <script src="__cart/store-cart.js"></script> przed skryptem sklepu, potem storeCart.add(sku, ilość), storeCart.on(render),
   storeCart.checkout().catch(e => pokaż e.message). Produkt bez kolorów: sku = null. */
(function () {
  'use strict';
  var w = window, d = document;
  if (w.storeCart) return;
  var me = d.currentScript, src;
  try { src = new URL(me && me.src ? me.src : '__cart/store-cart.js', w.location.href); } catch (e) { return; }
  var base = new URL('../', src);
  var KEY = 'store-cart:v1:' + base.host + base.pathname;
  var ATTR = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid'];
  var limits = { lines: 10, quantity: 20 }, config = null, offer = null, listeners = [], inflight = null;
  var at = function (p) { return new URL(p, base).href; };

  function blank() { return { v: 1, items: [], attribution: {}, intent: null }; }
  function read() {
    try {
      var s = JSON.parse(w.localStorage.getItem(KEY) || 'null');
      if (s && s.v === 1 && Array.isArray(s.items)) { s.attribution = s.attribution && typeof s.attribution === 'object' ? s.attribution : {}; return s; }
    } catch (e) { /* uszkodzony zapis albo brak pamięci */ }
    return blank();
  }
  function save() { try { w.localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* tryb prywatny: koszyk do zamknięcia karty */ } }
  var state = read();

  // Wejście z reklamy: ostatnie kliknięcie wygrywa (utm_*, fbclid — po nich sprzedaż trafia do kampanii; adres zostaje bez zmian).
  var q = new URLSearchParams(w.location.search), found = {};
  ATTR.forEach(function (k) { var v = q.get(k); if (v) found[k] = v.slice(0, 200); });
  if (Object.keys(found).length) state.attribution = found;
  // Powrót z kasy: opłacone zamówienie tego koszyka czyści go; przerwana płatność zostawia pozycje, a kolejna próba to nowy zamiar.
  var back = q.get('checkout');
  if (back === 'success' && state.intent && state.intent.orderId && q.get('order_id') === state.intent.orderId) { state.items = []; state.intent = null; }
  else if (back === 'cancel' || back === 'cancelled') state.intent = null;
  save();

  function options() { return config && config.options ? config.options : null; }
  function option(sku) { var o = options(); return o ? o.filter(function (x) { return x.sku_id === sku; })[0] || null : null; }
  function count() { return state.items.reduce(function (n, i) { return n + i.qty; }, 0); }
  function priced() { return !!(offer && typeof offer.price === 'number' && offer.price > 0); }
  function snapshot(reason, extra) {
    var detail = { reason: reason, items: api.items(), count: count(), total: api.total(), regularTotal: api.regularTotal() };
    for (var k in extra || {}) detail[k] = extra[k];
    return detail;
  }
  function emit(reason, extra) {
    var detail = snapshot(reason, extra);
    listeners.slice().forEach(function (fn) { try { fn(detail); } catch (e) { setTimeout(function () { throw e; }); } });
    try { w.dispatchEvent(new CustomEvent('storecart:change', { detail: detail })); } catch (e) { /* stara przeglądarka */ }
  }
  // Pozycje tej wersji sklepu: znane i dostępne kolory (albo jedna pozycja produktu bez kolorów), ten sam kolor połączony, limity.
  function clean() {
    var out = [], removed = [], opts = options();
    state.items.forEach(function (i) {
      var sku = i && typeof i.sku === 'string' ? i.sku : null, qty = Math.floor(Number(i && i.qty));
      if (!(qty >= 1)) return;
      if (config) {
        var o = option(sku);
        if (opts ? !o || !o.available : sku !== null) { removed.push({ sku: sku, name: o ? o.name : null }); return; }
      }
      var same = out.filter(function (x) { return x.sku === sku; })[0];
      if (same) same.qty += qty; else out.push({ sku: sku, qty: qty });
    });
    var left = limits.quantity;
    state.items = out.slice(0, limits.lines).map(function (i) { var n = Math.min(i.qty, left); left -= n; return { sku: i.sku, qty: n }; }).filter(function (i) { return i.qty > 0; });
    return removed;
  }
  function fail(code, extra) { var r = { ok: false, code: code }; for (var k in extra || {}) r[k] = extra[k]; return r; }
  function checkSku(sku) {
    if (!config) return sku === null || /^\d{1,30}$/.test(sku) ? null : 'UNKNOWN_VARIANT';
    var opts = options();
    if (!opts) return sku === null ? null : 'NO_VARIANTS';
    var o = option(sku);
    return !o ? (sku === null ? 'VARIANT_REQUIRED' : 'UNKNOWN_VARIANT') : o.available ? null : 'UNAVAILABLE';
  }

  var api = {
    version: 1,
    key: KEY,
    limits: limits,
    /** Spełnia się po wczytaniu kolorów (./cart.json) i ceny (./offer); błąd odczytu nie odrzuca — koszyk działa dalej. */
    ready: null,
    get busy() { return !!inflight; },
    /** Etykieta koloru w języku sklepu („Kolor”), null — produkt bez kolorów. */
    label: function () { return config ? config.label : null; },
    /** Kolory wersji sklepu: [{sku, name, image, available, quantity}] — „Dodaj inny kolor” pokazuje available=true. */
    variants: function () {
      return (options() || []).map(function (o) {
        var line = state.items.filter(function (i) { return i.sku === o.sku_id; })[0];
        return { sku: o.sku_id, name: o.name, image: o.image || null, available: !!o.available, quantity: line ? line.qty : 0 };
      });
    },
    offer: function () { return offer; },
    items: function () {
      return state.items.map(function (i) {
        var o = option(i.sku), unit = priced() ? offer.price : null;
        return { sku: i.sku, quantity: i.qty, name: o ? o.name : null, image: o ? o.image || null : null, available: o ? !!o.available : true,
          unitAmount: unit, amount: unit === null ? null : unit * i.qty, regularAmount: priced() && offer.discount_pct != null && offer.regular_price > offer.price ? offer.regular_price * i.qty : null };
      });
    },
    count: count,
    /** Suma w groszach według ./offer (null, gdy cena jest w przygotowaniu albo niedostępna); darmowa dostawa. */
    total: function () { return priced() ? offer.price * count() : null; },
    regularTotal: function () { return priced() && offer.discount_pct != null && offer.regular_price > offer.price ? offer.regular_price * count() : null; },
    /** Kwota w walucie i formacie sklepu (locale rynku z ./cart.json, waluta z ./offer). */
    format: function (minor) {
      var currency = offer && offer.currency ? String(offer.currency).toUpperCase() : 'PLN';
      try { return new Intl.NumberFormat((config && config.locale) || 'pl-PL', { style: 'currency', currency: currency }).format(minor / 100).replace(/\u202f/g, '\u00a0'); }
      catch (e) { return (minor / 100).toFixed(2) + ' ' + currency; }
    },
    /** Dodaje kolor (sku z product-variants.json; null — produkt bez kolorów); ten sam kolor zwiększa ilość. Wynik: {ok, quantity}
     *  albo {ok:false, code: LIMIT_QUANTITY | LIMIT_LINES | UNAVAILABLE | UNKNOWN_VARIANT | VARIANT_REQUIRED | NO_VARIANTS}. */
    add: function (sku, quantity) {
      sku = sku == null ? null : String(sku);
      var qty = Math.floor(Number(quantity == null ? 1 : quantity));
      if (!(qty >= 1)) return fail('INVALID_QUANTITY');
      var bad = checkSku(sku); if (bad) return fail(bad);
      var line = state.items.filter(function (i) { return i.sku === sku; })[0], room = limits.quantity - count();
      if (!line && state.items.length >= limits.lines) return fail('LIMIT_LINES', { limit: limits.lines });
      if (room <= 0) return fail('LIMIT_QUANTITY', { limit: limits.quantity });
      var added = Math.min(qty, room);
      if (line) line.qty += added; else state.items.push({ sku: sku, qty: added });
      save(); emit('add', { sku: sku, added: added });
      try { w.dispatchEvent(new CustomEvent('storecart:add', { detail: { sku: sku, quantity: added } })); } catch (e) { /* bez zdarzeń */ }
      return added < qty ? { ok: true, quantity: added, code: 'LIMIT_QUANTITY', limit: limits.quantity } : { ok: true, quantity: added };
    },
    /** Ustawia ilość koloru (0 usuwa); ilość ponad limit zamówienia zostaje przycięta (code LIMIT_QUANTITY). */
    setQuantity: function (sku, quantity) {
      sku = sku == null ? null : String(sku);
      var line = state.items.filter(function (i) { return i.sku === sku; })[0], qty = Math.floor(Number(quantity));
      if (!line) return fail('NOT_IN_CART');
      if (!(qty >= 1)) return api.remove(sku);
      var room = limits.quantity - (count() - line.qty), next = Math.min(qty, room);
      line.qty = next; save(); emit('quantity', { sku: sku });
      return next < qty ? { ok: true, quantity: next, code: 'LIMIT_QUANTITY', limit: limits.quantity } : { ok: true, quantity: next };
    },
    remove: function (sku) {
      sku = sku == null ? null : String(sku);
      var before = state.items.length;
      state.items = state.items.filter(function (i) { return i.sku !== sku; });
      if (state.items.length !== before) { save(); emit('remove', { sku: sku }); }
      return { ok: true, quantity: 0 };
    },
    clear: function () { state.items = []; state.intent = null; save(); emit('clear'); },
    /** Nasłuch zmian (dodanie, ilość, usunięcie, wczytanie ceny i kolorów, inna karta); zwraca funkcję wypisania. */
    on: function (fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (x) { return x !== fn; }); }; },
    /** Płatność: POST ./checkout {items, attribution} z jednym kluczem idempotencji na zawartość koszyka (ponowienie po błędzie sieci
     *  — ten sam klucz) i przejście do Stripe. Błąd: Error z message serwera w języku sklepu, code (np. VARIANT_NOT_READY, NETWORK)
     *  i status. {navigate:false} zwraca adres kasy bez przejścia. */
    checkout: function (opts) {
      opts = opts || {};
      if (inflight) return inflight;
      if (!state.items.length) { var empty = new Error('Empty cart'); empty.code = 'EMPTY_CART'; return Promise.reject(empty); }
      var items = state.items.map(function (i) { return i.sku ? { variant: i.sku, quantity: i.qty } : { quantity: i.qty }; });
      var sig = JSON.stringify(items);
      if (!state.intent || state.intent.sig !== sig) state.intent = { key: newKey(), sig: sig };
      var attribution = {}, k;
      for (k in state.attribution) attribution[k] = state.attribution[k];
      for (k in opts.attribution || {}) if (typeof opts.attribution[k] === 'string' && opts.attribution[k]) attribution[k] = opts.attribution[k].slice(0, 200);
      save(); emit('checkout');
      var key = state.intent.key;
      inflight = fetch(at('checkout'), { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': key }, body: JSON.stringify({ items: items, attribution: attribution }) })
        .then(function (r) { return r.json().catch(function () { return null; }).then(function (data) { return { r: r, data: data }; }); },
          function () { var e = new Error('Network error'); e.code = 'NETWORK'; e.status = 0; throw e; })
        .then(function (res) {
          var target = null;
          try { if (res.r.ok && res.data && typeof res.data.checkoutUrl === 'string') { var u = new URL(res.data.checkoutUrl, w.location.href); if (u.protocol === 'https:' || u.protocol === 'http:') target = u.href; } } catch (e) { target = null; }
          if (target) {
            if (state.intent && state.intent.key === key) { state.intent.orderId = res.data.orderId || null; save(); }
            if (opts.navigate !== false) w.location.assign(target);
            return { checkoutUrl: target, orderId: res.data.orderId || null };
          }
          // Odpowiedź serwera z błędem: ten zamiar jest rozliczony, kolejna próba to nowy klucz.
          if (state.intent && state.intent.key === key) { state.intent = null; save(); }
          var err = new Error(res.data && typeof res.data.error === 'string' && res.data.error.trim() ? res.data.error.trim().slice(0, 300) : 'Checkout unavailable');
          err.code = res.data && res.data.code || 'CHECKOUT_FAILED'; err.status = res.r.status; throw err;
        })
        .then(function (v) { inflight = null; emit('checkout-done'); return v; }, function (e) { inflight = null; emit('checkout-failed', { error: { code: e.code, message: e.message } }); throw e; });
      return inflight;
    }
  };
  function newKey() {
    if (w.crypto && typeof w.crypto.randomUUID === 'function') return 'cart-' + w.crypto.randomUUID();
    return 'cart-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12);
  }
  // Inna karta zmieniła koszyk tego sklepu: ten sam stan wszędzie.
  w.addEventListener('storage', function (e) { if (e.key === KEY) { state = read(); clean(); emit('sync'); } });
  api.ready = Promise.all([
    fetch(at('cart.json'), { cache: 'no-store', headers: { Accept: 'application/json' } }).then(function (r) { return r.ok ? r.json() : null; }).then(function (c) {
      if (c && c.v === 1) { config = c; if (c.limits) { limits.lines = c.limits.lines || limits.lines; limits.quantity = c.limits.quantity || limits.quantity; } }
    }, function () { /* bez konfiguracji: pozycje bez sprawdzenia kolorów, kasa i tak waliduje */ }),
    fetch(at('offer'), { cache: 'no-store', headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (o) { offer = o && typeof o === 'object' ? o : null; }, function () { offer = null; })
  ]).then(function () {
    var removed = clean(); save(); emit('ready', removed.length ? { removed: removed } : {});
    return api;
  });
  // Pasek kasy na telefonie. Jedyny wyjątek od „koszyk bez wyglądu”: gdy w otwartym oknie
  // koszyka ([aria-modal=true] / <dialog open>) przycisk [data-checkout] jest poza ekranem, a okno przewija się w środku, jego rząd
  // (i tuż nad nim [data-checkout-error] oraz pole [data-consent]) przykleja się do dołu okna — wygląd elementów zostaje sklepu, dochodzi
  // tylko tło okna i cień. Sklep, w którym przycisk widać od razu, zostaje bez zmian. Docelowo
  // przycisk i pole widać i da się kliknąć na telefonach od 360×600 do 430×932, w tym w niższych oknach przeglądarki Facebooka/Instagrama.
  // Oznaczenia przycisku, błędu i zgody w dwóch stylach paczek: [data-checkout]…
  // i [data-cart-checkout]… (sklepy sprzed kontraktu) — pasek działa w obu.
  (function checkoutBar() {
    var BUTTON = '[data-checkout],[data-cart-checkout]', ERROR = '[data-checkout-error],[data-cart-error]', CONSENT = '[data-consent],[data-cart-consent]';
    function background(el) {
      for (var n = el; n && n.nodeType === 1; n = n.parentElement) {
        var c = getComputedStyle(n).backgroundColor;
        if (c && c !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(c)) return c;
      }
      return '#fff';
    }
    function scroller(el) {
      for (var n = el.parentElement; n && n !== d.body && n !== d.documentElement; n = n.parentElement) {
        var st = getComputedStyle(n);
        if (/(auto|scroll)/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 1) return n;
      }
      return null;
    }
    function shown(el) { if (!el || el.closest('[hidden]')) return false; var st = getComputedStyle(el); return st.display !== 'none' && st.visibility !== 'hidden'; }
    function stick(el, bottom, color, last) {
      var s = el.style;
      s.position = 'sticky'; s.bottom = bottom + 'px'; s.zIndex = '3'; s.backgroundColor = color;
      if (last) { s.boxShadow = '0 -10px 14px -12px rgba(0,0,0,.35)'; s.paddingBottom = 'max(' + (getComputedStyle(el).paddingBottom || '0px') + ', env(safe-area-inset-bottom))'; }
    }
    function fit() {
      var buttons = d.querySelectorAll(BUTTON);
      for (var i = 0; i < buttons.length; i++) {
        var btn = buttons[i], dialog = btn.closest('[aria-modal="true"],dialog[open]'), row = btn.parentElement;
        if (!row || !shown(dialog)) continue;
        if (!row.hasAttribute('data-store-checkout-bar')) {
          var r = btn.getBoundingClientRect();
          if (r.top >= 0 && r.bottom <= w.innerHeight) continue;
          if (!scroller(row)) continue;
          row.setAttribute('data-store-checkout-bar', '');
        }
        var box = row.__storeScroller || scroller(row);
        if (!box) continue;
        row.__storeScroller = box;
        // Dół widocznej części okna: okno wyższe niż ekran albo z dolnym marginesem wewnętrznym nie zostawia luki pod paskiem.
        var base = Math.max(0, box.getBoundingClientRect().bottom - w.innerHeight) - (parseFloat(getComputedStyle(box).paddingBottom) || 0);
        var color = background(row), off = base + row.getBoundingClientRect().height;
        stick(row, base, color, true);
        var consent = dialog.querySelector(CONSENT), error = dialog.querySelector(ERROR), n = row.previousElementSibling;
        for (var k = 0; k < 2 && n; k++, n = n.previousElementSibling) {
          if (n !== error && !(consent && n.contains(consent))) break;
          if (shown(n)) { stick(n, off, color, false); off += n.getBoundingClientRect().height; }
        }
      }
    }
    var queued = false;
    function later() { if (queued) return; queued = true; (w.requestAnimationFrame || setTimeout)(function () { queued = false; fit(); }); }
    // Okno koszyka często wjeżdża animacją: pomiar w jej trakcie widzi przycisk na ekranie, więc po otwarciu sprawdzamy jeszcze
    // po 0,35 s i 0,9 s oraz po każdym końcu animacji/przejścia.
    function soon() { later(); setTimeout(later, 350); setTimeout(later, 900); }
    d.addEventListener('click', function () { setTimeout(soon, 0); }, true);
    d.addEventListener('transitionend', later, true);
    d.addEventListener('animationend', later, true);
    // Zdjęcie albo czcionka doczytane później (wolny internet w telefonie) przesuwają przycisk bez zmiany atrybutów.
    d.addEventListener('load', later, true);
    if (d.fonts && d.fonts.ready) d.fonts.ready.then(later, function () {});
    w.addEventListener('resize', later);
    w.addEventListener('storecart:change', soon);
    if (w.MutationObserver) new MutationObserver(later).observe(d.documentElement, { subtree: true, attributes: true, attributeFilter: ['hidden', 'open', 'class', 'aria-hidden'] });
  })();
  w.storeCart = api;
})();
