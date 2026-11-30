import {baza} from './db';
// Stan etapów, które trwają: liczby przy
// zakładkach Sprzedaż i Poczta produktu. Tylko baza, bez Meta i Stripe — jeden lekki odczyt, odpytywany rzadko (co 60 s).
// Zamówienia jak licznik w nawigacji: opłacone ze sklepów live, bez zakupów próbnych; poczta jak lista Poczty (bez potwierdzeń testowych).
export async function productSummary(productId:string){
 const row=(await baza().query(`SELECT
  (SELECT count(*)::int FROM store_orders o JOIN stores s ON s.id=o.store_id AND s.payment_mode='live'
    WHERE o.product_id IN (SELECT m.product_id FROM autonomous_product_map m WHERE m.source='ai' AND m.source_product_id=$1)
    AND o.paid_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM store_payments p WHERE p.store_order_id=o.id AND p.livemode=false)) AS orders,
  (SELECT count(*)::int FROM store_inbox_messages x JOIN store_launches l ON l.build_id=x.build_id JOIN store_build_runs r ON r.id=l.build_id
    JOIN store_build_drafts d ON d.id=r.draft_id
    WHERE d.source='ai' AND d.product_id=$1 AND x.direction='in' AND x.read_at IS NULL AND x.spam_state IS DISTINCT FROM 'spam'
    AND (x.verified_order_id IS NULL OR EXISTS(SELECT 1 FROM store_orders o JOIN stores s ON s.id=o.store_id WHERE o.id=x.verified_order_id AND s.payment_mode='live'))) AS unread`,[productId])).rows[0];
 return {orders:Number(row?.orders??0),unread:Number(row?.unread??0)};
}
