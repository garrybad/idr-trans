-- ============================================
-- SANCA ANCHOR - Database Schema (Supabase)
-- ============================================
-- Run this in Supabase SQL Editor to create tables

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================
-- ENUM Types
-- ============================================

CREATE TYPE transaction_type AS ENUM ('deposit', 'withdraw');

CREATE TYPE transaction_status AS ENUM (
  'pending_payment',
  'payment_received',
  'processing_stellar',
  'processing_disbursement',
  'completed',
  'failed',
  'expired'
);

-- ============================================
-- Partners Table
-- ============================================

CREATE TABLE partners (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  api_key_hash TEXT NOT NULL UNIQUE,
  webhook_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for API key lookups
CREATE INDEX idx_partners_api_key_hash ON partners(api_key_hash);

-- ============================================
-- Transactions Table
-- ============================================

CREATE TABLE transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  type transaction_type NOT NULL,
  status transaction_status NOT NULL DEFAULT 'pending_payment',
  amount_idr DECIMAL(20, 2) NOT NULL DEFAULT 0,
  amount_usdc DECIMAL(20, 7) NOT NULL DEFAULT 0,
  exchange_rate DECIMAL(20, 2) NOT NULL DEFAULT 0,
  fee_idr DECIMAL(20, 2) NOT NULL DEFAULT 0,
  fee_usdc DECIMAL(20, 7) NOT NULL DEFAULT 0,
  stellar_address TEXT NOT NULL,
  stellar_memo TEXT,
  stellar_tx_hash TEXT,
  midtrans_order_id TEXT UNIQUE,
  midtrans_payment_type TEXT,
  midtrans_transaction_id TEXT,
  bank_account_number TEXT,
  bank_name TEXT,
  bank_account_name TEXT,
  iris_payout_id TEXT,
  partner_id UUID NOT NULL REFERENCES partners(id),
  metadata JSONB,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ
);

-- Indexes for common queries
CREATE INDEX idx_transactions_partner_id ON transactions(partner_id);
CREATE INDEX idx_transactions_status ON transactions(status);
CREATE INDEX idx_transactions_type ON transactions(type);
CREATE INDEX idx_transactions_midtrans_order_id ON transactions(midtrans_order_id);
CREATE INDEX idx_transactions_stellar_memo ON transactions(stellar_memo);
CREATE INDEX idx_transactions_created_at ON transactions(created_at DESC);
CREATE INDEX idx_transactions_expires_at ON transactions(expires_at) WHERE status = 'pending_payment';

-- ============================================
-- Webhook Events Table (for idempotency)
-- ============================================

CREATE TABLE webhook_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  source TEXT NOT NULL, -- 'midtrans' or 'stellar'
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  transaction_id UUID REFERENCES transactions(id),
  processed BOOLEAN NOT NULL DEFAULT false,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX idx_webhook_events_source ON webhook_events(source);
CREATE INDEX idx_webhook_events_transaction_id ON webhook_events(transaction_id);
CREATE INDEX idx_webhook_events_processed ON webhook_events(processed) WHERE processed = false;

-- ============================================
-- Stellar Cursor Table (for payment watcher)
-- ============================================

CREATE TABLE stellar_cursor (
  id TEXT PRIMARY KEY DEFAULT 'default',
  last_paging_token TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Insert default cursor
INSERT INTO stellar_cursor (id, last_paging_token) VALUES ('default', 'now');

-- ============================================
-- Auto-update updated_at trigger
-- ============================================

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER update_transactions_updated_at
  BEFORE UPDATE ON transactions
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_partners_updated_at
  BEFORE UPDATE ON partners
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- ============================================
-- Row Level Security (RLS)
-- ============================================

-- Enable RLS on all tables
ALTER TABLE partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE stellar_cursor ENABLE ROW LEVEL SECURITY;

-- Service role can access everything (for server-side operations)
CREATE POLICY "Service role full access" ON partners
  FOR ALL USING (true) WITH CHECK (true);

CREATE POLICY "Service role full access" ON transactions
  FOR ALL USING (true) WITH CHECK (true);

CREATE POLICY "Service role full access" ON webhook_events
  FOR ALL USING (true) WITH CHECK (true);

CREATE POLICY "Service role full access" ON stellar_cursor
  FOR ALL USING (true) WITH CHECK (true);
