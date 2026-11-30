# AliExpress Sandbox Contract

AliExpress Open Platform does not provide a safe, isolated order sandbox. The application therefore exposes a local `sandbox` Spring profile that replaces the real HTTP adapter with an in-memory implementation of the same domain port.

## Profile

Run with:

```bash
SPRING_PROFILES_ACTIVE=sandbox ./gradlew bootRun
```

The profile uses H2 in PostgreSQL compatibility mode and Liquibase migrations, so it can exercise persistence without a local PostgreSQL instance.

## Simulated Endpoints

### `aliexpress.trade.buy.placeorder`

Production payload key:

```json
{
  "param_place_order_request": {
    "out_order_id": "store-order-1",
    "logistics_address": {
      "contact_person": "Jan Kowalski",
      "mobile_no": "+48123123123",
      "email": "jan@example.com",
      "country": "PL",
      "province": "Mazowieckie",
      "city": "Warszawa",
      "address": "Prosta 1",
      "address2": "",
      "zip": "00-001"
    },
    "product_items": [
      {
        "product_id": "100500123",
        "sku_attr": "14:200300456",
        "product_count": 2,
        "logistics_service_name": "AliExpress Standard Shipping"
      }
    ]
  }
}
```

Sandbox response shape:

```json
{
  "method": "aliexpress.trade.buy.placeorder",
  "aliexpress_trade_buy_placeorder_response": {
    "result": {
      "is_success": true,
      "order_list": {
        "number": ["SANDBOX-AE-1001"]
      },
      "out_order_id": "store-order-1"
    }
  }
}
```

### `aliexpress.trade.ds.order.get`

Production payload key:

```json
{
  "single_order_query": {
    "order_id": "SANDBOX-AE-1001"
  }
}
```

Sandbox response shape:

```json
{
  "method": "aliexpress.trade.ds.order.get",
  "aliexpress_trade_ds_order_get_response": {
    "result": {
      "id": "SANDBOX-AE-1001",
      "order_status": "WAIT_SELLER_SEND_GOODS",
      "logistics_no": "LP-SANDBOX1001",
      "logistics_service_name": "AliExpress Standard Shipping",
      "country": "PL"
    }
  }
}
```

### `aliexpress.logistics.ds.trackinginfo.query`

Production payload key:

```json
{
  "logistics_no": "LP-SANDBOX1001",
  "origin": "ESCROW",
  "out_ref": "SANDBOX-AE-1001",
  "service_name": "AliExpress Standard Shipping",
  "to_area": "PL"
}
```

Sandbox response shape:

```json
{
  "method": "aliexpress.logistics.ds.trackinginfo.query",
  "request_payload": {
    "logistics_no": "LP-SANDBOX1001",
    "origin": "ESCROW",
    "out_ref": "SANDBOX-AE-1001",
    "service_name": "AliExpress Standard Shipping",
    "to_area": "PL"
  },
  "aliexpress_logistics_ds_trackinginfo_query_response": {
    "result": {
      "success": true,
      "logistics_no": "LP-SANDBOX1001",
      "tracking_number": "LP-SANDBOX1001",
      "logistics_status": "ACCEPTED_BY_CARRIER",
      "details": [
        {
          "event_desc": "Sandbox shipment accepted by carrier",
          "event_date": "2026-06-29T00:00:00Z"
        }
      ]
    }
  }
}
```
