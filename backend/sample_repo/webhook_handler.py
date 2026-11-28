"""
Webhook Handler Module
Processes incoming Stripe-compatible webhook events for payment lifecycle updates.

BUG (BUG-002): handle_webhook_event() uses unsafe dict key access on optional
nested fields in event["data"]["object"]. For certain Stripe event types
(e.g., payment_intent.created, payment_intent.amount_capturable_updated),
the following fields may be absent:
  - event["data"]["object"]["metadata"]          → KeyError: 'metadata'
  - event["data"]["object"]["charges"]["data"]   → KeyError: 'charges'
  - event["data"]["object"]["last_payment_error"] → KeyError: 'last_payment_error'

This causes ALL webhooks of those types to crash with an unhandled KeyError,
resulting in Stripe retrying the webhook 72 times over 72 hours before giving
up — leaving payment statuses permanently stuck in 'pending'.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
from typing import Any

from database_models import DatabaseSession, Payment, WebhookEvent

logger = logging.getLogger(__name__)

# In production, load from environment variable
WEBHOOK_SECRET = "whsec_test_secret_replace_in_production"


class WebhookVerificationError(Exception):
    """Raised when a webhook's HMAC signature cannot be verified."""


class WebhookProcessingError(Exception):
    """Raised when a webhook event cannot be processed."""


def verify_webhook_signature(payload: bytes, signature_header: str) -> bool:
    """
    Verify the webhook HMAC-SHA256 signature.

    Stripe signature header format:
      t=<unix_timestamp>,v1=<hex_signature>

    Args:
        payload: Raw request body bytes.
        signature_header: Value of the Stripe-Signature HTTP header.

    Returns:
        True if the signature is valid, False otherwise.
    """
    try:
        parts = dict(item.split("=", 1) for item in signature_header.split(","))
        timestamp = parts.get("t", "")
        expected_sig = parts.get("v1", "")

        signed_payload = f"{timestamp}.{payload.decode('utf-8')}"
        computed = hmac.new(
            WEBHOOK_SECRET.encode("utf-8"),
            signed_payload.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()

        return hmac.compare_digest(computed, expected_sig)
    except (ValueError, KeyError, AttributeError):
        return False


def handle_webhook_event(raw_payload: bytes, signature_header: str) -> dict:
    """
    Parse and dispatch a webhook event from the payment gateway.

    BUG: All field accesses on `data_object` use direct dict indexing (`[]`)
    instead of `.get()` with a default value. For event types where these
    fields are absent (payment_intent.created, charge.updated, etc.),
    this raises KeyError and aborts the webhook handler mid-transaction,
    leaving the WebhookEvent row uncommitted and the payment status unchanged.

    Args:
        raw_payload: Raw JSON bytes of the webhook request body.
        signature_header: Stripe-Signature header value for HMAC verification.

    Returns:
        Acknowledgement dict with event id and type.

    Raises:
        WebhookVerificationError: If the signature is invalid.
    """
    if not verify_webhook_signature(raw_payload, signature_header):
        raise WebhookVerificationError(
            "Webhook signature verification failed — possible replay attack or misconfigured secret"
        )

    event: dict[str, Any] = json.loads(raw_payload)
    event_id = event["id"]
    event_type = event["type"]
    data_object: dict[str, Any] = event["data"]["object"]

    with DatabaseSession() as session:
        # Persist the raw event for audit trail before processing
        webhook_record = WebhookEvent(
            id=event_id,
            event_type=event_type,
            payload=raw_payload.decode("utf-8"),
            processed=False,
        )
        session.add(webhook_record)

        if event_type == "payment_intent.succeeded":
            # BUG: data_object["metadata"] raises KeyError if metadata is absent
            # (e.g., payment_intent created via Stripe Dashboard without metadata)
            payment_id = data_object["metadata"]["payment_id"]

            # BUG: data_object["charges"] raises KeyError for payment intents
            # that use the newer "latest_charge" field instead of "charges"
            charge_id = data_object["charges"]["data"][0]["id"]

            payment = session.query(Payment).filter_by(id=payment_id).first()
            if payment:
                payment.status = "completed"
                payment.charge_id = charge_id
                logger.info("Payment %s marked completed via webhook", payment_id)

        elif event_type == "payment_intent.payment_failed":
            # BUG: Both field accesses below can raise KeyError
            payment_id = data_object["metadata"]["payment_id"]
            failure_message = data_object["last_payment_error"]["message"]

            payment = session.query(Payment).filter_by(id=payment_id).first()
            if payment:
                payment.status = "failed"
                payment.failure_reason = failure_message
                logger.warning(
                    "Payment %s failed via webhook: %s", payment_id, failure_message
                )

        elif event_type == "charge.refunded":
            charge_id = data_object["id"]
            payment = session.query(Payment).filter_by(charge_id=charge_id).first()
            if payment:
                payment.status = "refunded"
                logger.info("Payment with charge %s marked refunded via webhook", charge_id)

        else:
            logger.info("Received unhandled webhook event type: %s", event_type)

        webhook_record.processed = True
        session.commit()

    return {"received": True, "event_id": event_id, "type": event_type}
