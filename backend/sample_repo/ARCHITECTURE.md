# Payment Microservice — Architecture

## Overview

This microservice handles end-to-end payment processing for the checkout platform, including:

- **Payment initiation & capture** via an external payment gateway (Stripe-compatible API)
- **Webhook processing** for asynchronous payment lifecycle events
- **Idempotent transaction ledger** with full audit trail for every charge, refund, and failure

## Service Diagram

```
┌─────────────────────────────────────────────────────────┐
│                   API Gateway (Kong)                     │
└──────────────────────┬──────────────────────────────────┘
                       │
          ┌────────────┴────────────┐
          │                         │
┌─────────▼──────────┐   ┌─────────▼──────────┐
│   Payment Service   │   │   Webhook Handler   │
│  payment_processor  │   │  webhook_handler    │
└─────────┬──────────┘   └─────────┬──────────┘
          │                         │
          └────────────┬────────────┘
                       │
          ┌────────────▼────────────┐
          │   SQLAlchemy ORM Layer   │
          │   database_models        │
          └────────────┬────────────┘
                       │
          ┌────────────▼────────────┐
          │   SQLite (dev) /         │
          │   PostgreSQL (prod)      │
          └─────────────────────────┘
```

## Known Bugs — Demo Data for PatchPilot

| ID | File | Function | Bug | Severity |
|----|------|----------|-----|----------|
| BUG-001 | `payment_processor.py` | `process_payment()` | Missing idempotency check — network retries cause duplicate charges on the same `payment_id` | CRITICAL |
| BUG-002 | `webhook_handler.py` | `handle_webhook_event()` | Unsafe `dict["key"]` access on optional nested fields (`metadata`, `charges`, `last_payment_error`) — raises `KeyError` on certain Stripe event shapes | HIGH |
| BUG-003 | `database_models.py` | `DatabaseSession.__exit__()` | Missing `session.rollback()` in exception path — leaves connections in dirty state, exhausting the connection pool | HIGH |

## Data Flow

### Payment Creation (Happy Path)
1. Client `POST /v1/payments` with `amount`, `currency`, `card_token`, `customer_id`
2. `process_payment()` creates a `Payment` record (`status=pending`)
3. External gateway is charged via `PaymentGateway.charge()`
4. An immutable `Transaction` ledger entry is created for the charge
5. `Payment.status` updated to `completed`

### Webhook Processing
1. Gateway `POST /v1/webhooks` with `Stripe-Signature` header
2. HMAC-SHA256 signature verified against `WEBHOOK_SECRET`
3. `WebhookEvent` stored for audit and replay
4. Payment state updated based on `event.type`

## Configuration

| Variable | Description | Default |
|----------|-------------|---------|
| `DATABASE_URL` | SQLAlchemy connection string | `sqlite:///./payments.db` |
| `WEBHOOK_SECRET` | HMAC key for Stripe webhook verification | *(required)* |
| `GATEWAY_API_KEY` | External payment gateway API key | *(required)* |
| `IDEMPOTENCY_TTL_SECONDS` | Window for idempotency key deduplication | `86400` |
