// Wyłączanie poda (połączenia przy wdrożeniach pod rząd). Po SIGTERM pod kończy sesje agentów i przebiegi workerów
// do ~30 min (terminationGracePeriodSeconds 1830), a do tej pory przez cały ten czas trzymał obie pule (sklepy: 2 stałe połączenia,
// zaplecze: wszystko, czego użył w ostatnich 10 s) — przy wdrożeniach pod rząd 3 pody naraz to do 3 × 16 + kopia > 37 wolnych.
// Teraz kolejność jest taka:
// 1. serwer HTTP przestaje przyjmować połączenia (Traefik już nie kieruje ruchu — preStop 15 s), wolne połączenia keep-alive zamyka
//    od razu, a odpowiedzi na trwające żądania idą z „Connection: close” (server.ts);
// 2. workery dostają sygnał końca od razu (nie biorą nowej pracy, kończą trwającą) — równolegle z końcem żądań;
// 3. gdy trwające żądania się skończą (najwyżej HTTP_DRAIN_MS; dłuższe kończą się normalnie, już na zapleczu) — oddajPolaczenia():
//    pula sklepów zamknięta, zaplecze do 2 połączeń (db.ts shutdownConfig), połączenie blokad zamknięte, gdy nie jest potrzebne;
// 4. po końcu workerów i żądań — zamknięcie wszystkich połączeń.
// Log jako zdarzenia JSON (B-15): pod_wylacza_sie, worker_blad, pod_wylaczony.
import type {Server} from 'node:http';
import {bladBazy,closeDb,oddajPolaczenia,otwartePolaczenia,shutdownConfig,wpis} from './db';

export const HTTP_DRAIN_MS = 30_000;
type Stop = () => Promise<unknown> | unknown;
export async function wylaczPoda(o: {server: Server; workers: Stop[]; drainMs?: number; log?: (line: string) => void}) {
  const log = o.log ?? ((line: string) => console.log(line)), started = Date.now(), drainMs = o.drainMs ?? HTTP_DRAIN_MS;
  const closed = new Promise<void>(resolve => o.server.close(() => resolve()));
  // close() zamyka tylko te połączenia keep-alive, które są wolne w tej chwili; połączenie z trwającym żądaniem po odpowiedzi zostałoby
  // otwarte do keepAliveTimeout klienta (w teście ~4 s) — zamykamy je, gdy tylko odpowiedź wyjdzie.
  o.server.closeIdleConnections();
  const idle = setInterval(() => o.server.closeIdleConnections(), 100);
  idle.unref();
  void closed.then(() => clearInterval(idle));
  const workers = Promise.allSettled(o.workers.map(stop => Promise.resolve().then(stop)));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const drained = await Promise.race([closed.then(() => true), new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), drainMs); })]);
  clearTimeout(timer);
  await oddajPolaczenia();
  const n = otwartePolaczenia();
  log(wpis('pod_wylacza_sie', {zadania_http: drained ? 'zakonczone' : 'trwaja', po_ms: Date.now() - started, ...(drained ? {} : {limit_ms: drainMs}),
    sklepy: n.sklepy, zaplecze: n.zaplecze, zaplecze_max: shutdownConfig().max, blokady: n.blokady}));
  const results = await workers;
  for (const r of results) if (r.status === 'rejected') log(wpis('worker_blad', bladBazy(r.reason)));
  await closed;
  await closeDb();
  log(wpis('pod_wylaczony', {po_s: Math.round((Date.now() - started) / 1000)}));
}
