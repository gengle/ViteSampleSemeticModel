---
title: Order Pipeline
type: workflow
status: draft
version: 0.3.0
owner: commerce-team
tags:
  - backend
  - events
---

# Order Pipeline

```mermaid
flowchart LR
  Cart --> Checkout --> Payment --> Fulfilment
```

1. Cart is validated
2. Payment is authorised
3. Fulfilment is notified via `order.paid`
