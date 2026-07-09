// ============================================
// SANCA ANCHOR - Type Definitions
// ============================================

// --- Transaction Types ---

export type TransactionType = 'deposit' | 'withdraw';

export type TransactionStatus =
  | 'pending_payment'       // Waiting for user to pay (deposit) or send USDC (withdraw)
  | 'payment_received'      // Payment/USDC received, processing
  | 'processing_stellar'    // Sending USDC on Stellar (deposit)
  | 'processing_disbursement' // Sending bank transfer (withdraw)
  | 'completed'             // Transaction finished successfully
  | 'failed'                // Transaction failed
  | 'expired';              // Transaction expired (timeout)

export type PaymentType = 'qris' | 'bank_transfer' | 'echannel';

export interface Transaction {
  id: string;
  type: TransactionType;
  status: TransactionStatus;
  amount_idr: number;
  amount_usdc: number;
  exchange_rate: number;
  fee_idr: number;
  fee_usdc: number;
  stellar_address: string;
  stellar_memo: string | null;
  stellar_tx_hash: string | null;
  midtrans_order_id: string | null;
  midtrans_payment_type: string | null;
  midtrans_transaction_id: string | null;
  bank_account_number: string | null;
  bank_name: string | null;
  bank_account_name: string | null;
  iris_payout_id: string | null;
  partner_id: string;
  metadata: Record<string, unknown> | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
}

// --- API Request Types ---

export interface DepositRequest {
  amount_idr: number;
  stellar_address: string;
  payment_type?: PaymentType; // Optional with Snap, chosen on the payment page
  bank?: string; // Optional with Snap
}

export interface WithdrawRequest {
  amount_usdc: number;
  bank_account_number: string;
  bank_name: string;
  bank_account_name: string;
}

// --- API Response Types ---

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

export interface DepositResponse {
  transaction_id: string;
  order_id: string;
  amount_idr: number;
  amount_usdc: number;
  exchange_rate: number;
  fee_idr: number;
  snap_token: string;
  redirect_url: string;
  expires_at: string;
}

export interface WithdrawResponse {
  transaction_id: string;
  amount_usdc: number;
  amount_idr: number;
  exchange_rate: number;
  fee_usdc: number;
  stellar_address: string;
  stellar_memo: string;
  expires_at: string;
}

// --- Midtrans Types ---

export interface MidtransNotification {
  transaction_time: string;
  transaction_status: string;
  transaction_id: string;
  status_message: string;
  status_code: string;
  signature_key: string;
  settlement_time?: string;
  payment_type: string;
  order_id: string;
  merchant_id: string;
  gross_amount: string;
  fraud_status?: string;
  currency: string;
}

export interface MidtransChargeParams {
  payment_type: string;
  transaction_details: {
    order_id: string;
    gross_amount: number;
  };
  bank_transfer?: {
    bank: string;
  };
  qris?: {
    acquirer: string;
  };
  echannel?: {
    bill_info1: string;
    bill_info2: string;
  };
  custom_expiry?: {
    expiry_duration: number;
    unit: string;
  };
}

// --- Partner Types ---

export interface Partner {
  id: string;
  name: string;
  api_key_hash: string;
  webhook_url: string | null;
  is_active: boolean;
  created_at: string;
}

// --- Webhook Event Types ---

export interface WebhookEvent {
  id: string;
  source: 'midtrans' | 'stellar';
  event_type: string;
  payload: Record<string, unknown>;
  transaction_id: string | null;
  processed: boolean;
  created_at: string;
}

// --- Exchange Rate Types ---

export interface ExchangeRate {
  idr_per_usdc: number;
  usdc_per_idr: number;
  fee_percentage: number;
  updated_at: string;
}

// --- Stellar Types ---

export interface StellarPayment {
  id: string;
  transaction_hash: string;
  from: string;
  to: string;
  asset_code: string;
  asset_issuer: string;
  amount: string;
  memo?: string;
  memo_type?: string;
  created_at: string;
}

// --- Auth Context ---

export interface AuthContext {
  partner_id: string;
  partner_name: string;
  auth_type: 'api_key' | 'jwt';
}
