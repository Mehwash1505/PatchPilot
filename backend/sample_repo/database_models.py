"""
Database Models Module
SQLAlchemy ORM models and session management for the payment microservice.

BUG (BUG-003): DatabaseSession.__exit__() is missing session.rollback() in the
exception path. When a database operation fails mid-transaction, the session is
left in a dirty/invalid state. Subsequent operations on the same connection pool
connection will raise:
  sqlalchemy.exc.InvalidRequestError: Can't reconnect until invalid transaction
  is rolled back.
This progressively exhausts the connection pool under load.
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime
from typing import Optional

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Numeric,
    String,
    Text,
    create_engine,
)
from sqlalchemy.orm import Session, declarative_base, relationship, sessionmaker

logger = logging.getLogger(__name__)

Base = declarative_base()

DATABASE_URL = "sqlite:///./payments.db"  # Swap to PostgreSQL DSN in production
engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

# Create tables on module import (dev convenience; use Alembic in production)
Base.metadata.create_all(bind=engine)


class Payment(Base):
    """Represents a payment intent and its full lifecycle state."""

    __tablename__ = "payments"

    id = Column(String(64), primary_key=True, default=lambda: str(uuid.uuid4()))
    customer_id = Column(String(64), nullable=False, index=True)
    amount = Column(Numeric(12, 2), nullable=False)
    currency = Column(String(3), nullable=False, default="USD")
    status = Column(
        String(32), nullable=False, default="pending"
    )  # pending | completed | failed | refunded
    charge_id = Column(String(64), nullable=True, index=True)
    failure_reason = Column(Text, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=True, onupdate=datetime.utcnow)

    transactions = relationship(
        "Transaction", back_populates="payment", cascade="all, delete-orphan"
    )


class Transaction(Base):
    """Immutable ledger entry for each payment event (charge, refund, dispute)."""

    __tablename__ = "transactions"

    id = Column(String(64), primary_key=True, default=lambda: str(uuid.uuid4()))
    payment_id = Column(
        String(64), ForeignKey("payments.id"), nullable=False, index=True
    )
    charge_id = Column(String(64), nullable=False)
    amount = Column(Numeric(12, 2), nullable=False)  # Negative for refunds
    status = Column(String(32), nullable=False)  # succeeded | refunded | failed
    processed_at = Column(DateTime, nullable=False, default=datetime.utcnow)

    payment = relationship("Payment", back_populates="transactions")


class WebhookEvent(Base):
    """Stores received webhook events for audit trail and replay capability."""

    __tablename__ = "webhook_events"

    id = Column(String(64), primary_key=True)  # Stripe event ID (globally unique)
    event_type = Column(String(64), nullable=False, index=True)
    payload = Column(Text, nullable=False)
    processed = Column(Boolean, nullable=False, default=False)
    received_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    error = Column(Text, nullable=True)


class DatabaseSession:
    """
    Context manager for database sessions.

    BUG: __exit__ is missing session.rollback() before session.close().
    When an exception occurs mid-transaction, the session's transaction is left
    in an invalid state. SQLAlchemy's connection pool will attempt to reuse the
    connection but cannot because a transaction is still open (not rolled back).
    This causes InvalidRequestError on the next DB operation and, under traffic,
    exhausts the connection pool entirely (all 32 connections become invalid).

    Fix: add `self._session.rollback()` in the `if exc_type is not None:` block
    before calling `self._session.close()`.
    """

    def __init__(self) -> None:
        self._session: Optional[Session] = None

    def __enter__(self) -> Session:
        self._session = SessionLocal()
        return self._session

    def __exit__(
        self,
        exc_type: Optional[type],
        exc_val: Optional[BaseException],
        exc_tb: object,
    ) -> bool:
        assert self._session is not None, "Session was never opened"
        if exc_type is not None:
            # BUG: self._session.rollback() is MISSING here.
            # The dirty transaction is never rolled back, corrupting the
            # connection for all future callers that receive it from the pool.
            logger.error(
                "Database session error — connection left in dirty state: %s", exc_val
            )
        self._session.close()
        return False  # Re-raise the original exception
