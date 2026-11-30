import { useEffect, useState } from "react";
import { supplierMoney } from "../lib/supplier-money";
import { deliveryText } from "../../../shared/offer-availability";
import { deliveryDays, overDeliveryRule } from "../../../shared/delivery-days";
import { Button } from "./ui/button";
import { Fold } from "./common";

/** Opcje wysyłki oferty: gdy płatna jest szybsza od darmowej, wybór i zatwierdzenie należą do operatorki.
 *  Bez decyzji (jedna opcja albo wybór już zapisany) koszt i termin stoją w „Dostawa”, a inne opcje są zwinięte. Termin ponad 14 dni
 *  ma kolor ostrzeżenia — zamiast karty „Oferta wymaga akceptacji”, bez dodatkowych napisów. */
export function ShippingChoice({ product, busy, onChoose }: { product: any; busy: boolean; onChoose: (service: string) => void }) {
  const options: any[] = product.shipping_all ?? product.shipping_options ?? [];
  const [picked, setPicked] = useState<string>(product.shipping_service ?? "");
  useEffect(() => setPicked(product.shipping_service ?? ""), [product.shipping_service,product.product_id,product.sku_id]);
  const needed = !!product.shipping_choice_needed;
  if (!options.length) return <p className="side-text">Brak zapisanych opcji dostawy — odśwież dane oferty.</p>;
  if (!needed && options.length < 2) return null;
  const body = <>
    <div className="supplier-shipping-list">{options.map(o => <label key={o.serviceName}>
      <input type="radio" name="shipping-choice" checked={picked === o.serviceName} onChange={() => setPicked(o.serviceName)} disabled={busy} />
      <span><b>{Number(o.freightAmount) === 0 ? "Darmowa" : supplierMoney(o.freightAmount,o.freightCurrency,product.costs_pln)}</b> · <span className={overDeliveryRule(deliveryDays(o.estimatedDeliveryTime)) ? "text-warning" : undefined}>{deliveryText(o.estimatedDeliveryTime) ?? "termin nieznany"}</span> · {o.serviceName}</span>
    </label>)}</div>
    {(needed || picked !== product.shipping_service) && <Button size="sm" className="justify-self-start" disabled={busy || !picked} onClick={() => onChoose(picked)}>Zatwierdź wysyłkę</Button>}
  </>;
  return needed ? <div className="supplier-red-flags supplier-decision" role="alert"><strong>Wybierz wysyłkę — płatna jest szybsza od darmowej</strong>{body}</div>
    : <Fold className="supplier-shipping" title="Opcje dostawy" count={options.length} hint={product.shipping_choice ? "wybrana przez Ciebie" : undefined}>{body}</Fold>;
}
