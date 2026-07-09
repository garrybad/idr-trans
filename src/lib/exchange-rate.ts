// ============================================
// SANCA ANCHOR - Exchange Rate Management
// ============================================

import { createLogger } from './logger';
import type { ExchangeRate } from '@/types';

const logger = createLogger('ExchangeRate');

// --- Configuration ---

// Default rate: 1 USDC = 16,500 IDR (approximate current rate)
// In production, this should be fetched from a price feed
const DEFAULT_IDR_PER_USDC = 16_500;

// Fee percentage for USDC transfers (on-ramp and off-ramp)
const FEE_PERCENTAGE = 0.5; // 0.5% fee

// Transaction limit: $20 USD worth
const MAX_USDC_PER_TRANSACTION = 20;

/**
 * Get current exchange rate.
 * TODO: In production, integrate with a price feed API (e.g., CoinGecko, Binance)
 */
export function getRate(): ExchangeRate {
  const idrPerUsdc = DEFAULT_IDR_PER_USDC;

  return {
    idr_per_usdc: idrPerUsdc,
    usdc_per_idr: 1 / idrPerUsdc,
    fee_percentage: FEE_PERCENTAGE,
    updated_at: new Date().toISOString(),
  };
}

/**
 * Calculate deposit (on-ramp) amounts.
 * User pays IDR → receives USDC.
 * Fee is deducted from the USDC amount sent to user.
 */
export function calculateDeposit(amountIDR: number): {
  amount_idr: number;
  amount_usdc: number;
  fee_idr: number;
  fee_usdc: number;
  exchange_rate: number;
} {
  const rate = getRate();

  // Convert IDR to USDC
  const grossUSDC = amountIDR / rate.idr_per_usdc;

  // Calculate fee in USDC (fee on the transfer)
  const feeUSDC = grossUSDC * (rate.fee_percentage / 100);
  const feeIDR = feeUSDC * rate.idr_per_usdc;

  // Net USDC user receives
  const netUSDC = grossUSDC - feeUSDC;

  return {
    amount_idr: amountIDR,
    amount_usdc: parseFloat(netUSDC.toFixed(7)), // Stellar uses 7 decimals
    fee_idr: parseFloat(feeIDR.toFixed(2)),
    fee_usdc: parseFloat(feeUSDC.toFixed(7)),
    exchange_rate: rate.idr_per_usdc,
  };
}

/**
 * Calculate withdrawal (off-ramp) amounts.
 * User sends USDC → receives IDR.
 * Fee is deducted from the IDR amount sent to user's bank.
 */
export function calculateWithdraw(amountUSDC: number): {
  amount_idr: number;
  amount_usdc: number;
  fee_idr: number;
  fee_usdc: number;
  exchange_rate: number;
} {
  const rate = getRate();

  // Calculate fee in USDC (fee on the transfer)
  const feeUSDC = amountUSDC * (rate.fee_percentage / 100);
  const feeIDR = feeUSDC * rate.idr_per_usdc;

  // Net USDC after fee
  const netUSDC = amountUSDC - feeUSDC;

  // Convert net USDC to IDR
  const amountIDR = netUSDC * rate.idr_per_usdc;

  return {
    amount_idr: parseFloat(amountIDR.toFixed(2)),
    amount_usdc: amountUSDC,
    fee_idr: parseFloat(feeIDR.toFixed(2)),
    fee_usdc: parseFloat(feeUSDC.toFixed(7)),
    exchange_rate: rate.idr_per_usdc,
  };
}

/**
 * Validate transaction limits.
 * Current limit: $20 USDC per transaction.
 */
export function validateLimit(amountUSDC: number): {
  valid: boolean;
  message?: string;
} {
  if (amountUSDC <= 0) {
    return { valid: false, message: 'Amount must be greater than 0' };
  }

  if (amountUSDC > MAX_USDC_PER_TRANSACTION) {
    return {
      valid: false,
      message: `Amount exceeds maximum limit of ${MAX_USDC_PER_TRANSACTION} USDC per transaction`,
    };
  }

  return { valid: true };
}

/**
 * Validate IDR amount for deposit.
 */
export function validateDepositAmount(amountIDR: number): {
  valid: boolean;
  message?: string;
} {
  if (amountIDR <= 0) {
    return { valid: false, message: 'Amount must be greater than 0' };
  }

  const rate = getRate();
  const usdcEquivalent = amountIDR / rate.idr_per_usdc;

  if (usdcEquivalent > MAX_USDC_PER_TRANSACTION) {
    const maxIDR = MAX_USDC_PER_TRANSACTION * rate.idr_per_usdc;
    return {
      valid: false,
      message: `Amount exceeds maximum limit of Rp ${maxIDR.toLocaleString('id-ID')} (${MAX_USDC_PER_TRANSACTION} USDC) per transaction`,
    };
  }

  // Minimum amount: Rp 10,000
  if (amountIDR < 10_000) {
    return {
      valid: false,
      message: 'Minimum deposit amount is Rp 10,000',
    };
  }

  return { valid: true };
}

/**
 * Get limits and supported payment methods info.
 */
export function getInfo() {
  const rate = getRate();

  return {
    name: 'Sanca Anchor',
    version: '1.0.0',
    network: process.env.STELLAR_NETWORK || 'testnet',
    asset: {
      code: 'USDC',
      issuer:
        process.env.STELLAR_NETWORK === 'mainnet'
          ? process.env.USDC_ISSUER_MAINNET
          : process.env.USDC_ISSUER_TESTNET,
    },
    limits: {
      max_usdc_per_transaction: MAX_USDC_PER_TRANSACTION,
      max_idr_per_transaction: MAX_USDC_PER_TRANSACTION * rate.idr_per_usdc,
      min_idr_deposit: 10_000,
    },
    fees: {
      percentage: FEE_PERCENTAGE,
      description: 'Fee applied on USDC transfers',
    },
    supported_payment_methods: {
      deposit: [
        { type: 'qris', name: 'QRIS', description: 'Scan QR Code via e-wallet or mobile banking' },
        { type: 'bank_transfer', name: 'Virtual Account', banks: ['bca', 'bni', 'bri', 'permata'] },
        { type: 'echannel', name: 'Mandiri Bill Payment', description: 'Pay via Mandiri ATM/Internet Banking' },
      ],
    },
    exchange_rate: rate,
  };
}
