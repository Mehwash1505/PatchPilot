"""
Payment Processor Module
Handles payment initiation, capture, and refund workflows for the checkout service.

BUG (BUG-001): process_payment() lacks an idempotency check.
If a client retries a failed network request (or a user double-clicks "Pay"),
this function will be invoked twice with the same payment_id. Because there is
no guard checking whether a Payment with that ID already exists in the database
(and no unique constraint violation handling), it will:
  1. Create a duplicate Payment row (causing an IntegrityError on most DBs, or
     a silent duplicate on databases without strict unique enforcement).
  2. Charge the customer's card a second time via the external gateway.
  3. Create a second Transaction ledger entry for the duplicate charge.

Impact: Double charges detected in production at a rate of ~12 per hour during
peak checkout load. Stripe dispute rate increased 340% over the last 24 hours.
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional

from database_models import DatabaseSession, Payment, Transaction

logger = logging.getLogger(__name__)


class PaymentError(Exception):
    """Base exception for all payment processing errors."""


class InsufficientFundsError(PaymentError):
    """Raised when the customer's payment method is declined for insufficient funds."""


class PaymentGateway:
    """
    Thin wrapper around the external payment gateway API (Stripe-compatible).
    In production this would be the stripe-python SDK.
    """

    def charge(
        self,
        amount: Decimal,
        currency: str,
        card_token: str,
    ) -> dict:
        """Submit a charge to the external gateway. Returns the charge record."""
        # In production: stripe.PaymentIntent.create(...)
        return {
            "charge_id": f"ch_{uuid.uuid4().hex[:16]}",
            "status": "succeeded",
            "amount": int(amount * 100),  # Gateway uses integer cents
            "currency": currency.lower(),
        }

    def refund(self, charge_id: str, amount: Optional[Decimal] = None) -> dict:
        """Issue a full or partial refund for an existing charge."""
        return {
            "refund_id": f"re_{uuid.uuid4().hex[:16]}",
            "charge_id": charge_id,
            "status": "succeeded",
        }


gateway = PaymentGateway()


def process_payment(
    payment_id: str,
    amount: Decimal,
    currency: str,
    card_token: str,
    customer_id: str,
) -> dict:
    """
    Process a payment for the given payment_id.

    BUG: There is no idempotency check at the start of this function.
    A correct implementation would first query the database for an existing
    Payment with `id == payment_id`. If found and status == 'completed',
    return the existing result immediately without re-charging the card.
    If found and status == 'pending', it means processing is in-flight —
    raise a conflict error or wait.

    Without this check, every retry creates a new charge on the card.
    """
    logger.info(
        "Processing payment %s for customer %s — amount %s %s",
        payment_id,
        customer_id,
        amount,
        currency,
    )

    with DatabaseSession() as session:
        # BUG: Missing idempotency check here.
        # Should be:
        #   existing = session.query(Payment).filter_by(id=payment_id).first()
        #   if existing:
        #       if existing.status == "completed":
        #           return {"payment_id": payment_id, "status": "succeeded",
        #                   "charge_id": existing.charge_id, ...}
        #       raise PaymentError(f"Payment {payment_id} already in state: {existing.status}")

        payment = Payment(
            id=payment_id,
            customer_id=customer_id,
            amount=amount,
            currency=currency,
            status="pending",
            created_at=datetime.now(timezone.utc),
        )
        session.add(payment)
        session.flush()  # Flush to catch IntegrityError early (but only if DB enforces it)

        try:
            charge_result = gateway.charge(amount, currency, card_token)

            transaction = Transaction(
                id=str(uuid.uuid4()),
                payment_id=payment_id,
                charge_id=charge_result["charge_id"],
                amount=amount,
                status="succeeded",
                processed_at=datetime.now(timezone.utc),
            )
            session.add(transaction)
            payment.status = "completed"
            payment.charge_id = charge_result["charge_id"]
            session.commit()

            logger.info(
                "Payment %s succeeded: charge %s", payment_id, charge_result["charge_id"]
            )
            return {
                "payment_id": payment_id,
                "status": "succeeded",
                "charge_id": charge_result["charge_id"],
                "amount": str(amount),
                "currency": currency,
            }

        except Exception as exc:
            payment.status = "failed"
            session.commit()
            logger.error("Payment %s failed: %s", payment_id, exc)
            raise PaymentError(f"Payment processing failed: {exc}") from exc


def issue_refund(
    payment_id: str,
    amount: Optional[Decimal] = None,
) -> dict:
    """
    Issue a full or partial refund for a completed payment.

    Args:
        payment_id: The payment to refund.
        amount: Refund amount. If None, issues a full refund.

    Returns:
        Refund details dict.

    Raises:
        PaymentError: If the payment is not found or not in a refundable state.
    """
    with DatabaseSession() as session:
        payment = session.query(Payment).filter_by(id=payment_id).first()
        if not payment:
            raise PaymentError(f"Payment {payment_id} not found")
        if payment.status != "completed":
            raise PaymentError(
                f"Cannot refund payment {payment_id} in state '{payment.status}'"
            )

        refund_amount = amount or payment.amount
        refund_result = gateway.refund(payment.charge_id, refund_amount)

        transaction = Transaction(
            id=str(uuid.uuid4()),
            payment_id=payment_id,
            charge_id=refund_result["refund_id"],
            amount=-refund_amount,  # Negative to indicate credit
            status="refunded",
            processed_at=datetime.now(timezone.utc),
        )
        session.add(transaction)
        payment.status = "refunded"
        session.commit()

        logger.info(
            "Refund %s issued for payment %s — amount %s",
            refund_result["refund_id"],
            payment_id,
            refund_amount,
        )
        return {
            "refund_id": refund_result["refund_id"],
            "payment_id": payment_id,
            "amount": str(refund_amount),
            "status": "refunded",
        }
