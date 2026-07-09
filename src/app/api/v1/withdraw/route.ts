// ============================================
// SANCA ANCHOR - Withdraw (Off-ramp) Endpoint
// ============================================

import { authenticate } from '@/middleware/auth';
import { checkRateLimit } from '@/middleware/rate-limit';
import { getSupabase } from '@/lib/supabase';
import { getAnchorPublicKey, generateMemo } from '@/lib/stellar';
import { calculateWithdraw, validateLimit } from '@/lib/exchange-rate';
import { errorResponse, successResponse, ValidationError } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import { v4 as uuidv4 } from 'uuid';
import type { WithdrawRequest, WithdrawResponse } from '@/types';

const logger = createLogger('Withdraw');

/**
 * POST /api/v1/withdraw
 * Initiate a withdrawal (off-ramp): User sends USDC → receives IDR via bank transfer.
 *
 * Request body:
 * {
 *   "amount_usdc": 10.0,
 *   "bank_account_number": "1234567890",
 *   "bank_name": "bca",
 *   "bank_account_name": "John Doe"
 * }
 *
 * Returns the anchor's Stellar address and memo for the user to send USDC to.
 */
export async function POST(request: Request) {
  try {
    // Authenticate
    const auth = await authenticate(request);
    checkRateLimit(auth.partner_id);

    // Parse request body
    const body = (await request.json()) as WithdrawRequest;

    // Validate required fields
    if (!body.amount_usdc || !body.bank_account_number || !body.bank_name || !body.bank_account_name) {
      throw new ValidationError(
        'Missing required fields: amount_usdc, bank_account_number, bank_name, bank_account_name'
      );
    }

    // Validate amount limits
    const limitValidation = validateLimit(body.amount_usdc);
    if (!limitValidation.valid) {
      throw new ValidationError(limitValidation.message!);
    }

    // Validate bank name
    const supportedBanks = ['bca', 'bni', 'bri', 'mandiri', 'permata', 'cimb', 'bsi'];
    if (!supportedBanks.includes(body.bank_name.toLowerCase())) {
      throw new ValidationError(
        `Unsupported bank. Must be one of: ${supportedBanks.join(', ')}`
      );
    }

    // Calculate conversion
    const conversion = calculateWithdraw(body.amount_usdc);

    // Generate transaction ID and memo
    const transactionId = uuidv4();
    const memo = generateMemo(transactionId);

    // Get anchor's Stellar address
    const anchorAddress = getAnchorPublicKey();

    // Set expiry (2 hours for USDC payment)
    const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);

    // Save transaction to database
    const supabase = getSupabase();
    const { error: dbError } = await supabase.from('transactions').insert({
      id: transactionId,
      type: 'withdraw',
      status: 'pending_payment',
      amount_idr: conversion.amount_idr,
      amount_usdc: conversion.amount_usdc,
      exchange_rate: conversion.exchange_rate,
      fee_idr: conversion.fee_idr,
      fee_usdc: conversion.fee_usdc,
      stellar_address: anchorAddress,
      stellar_memo: memo,
      bank_account_number: body.bank_account_number,
      bank_name: body.bank_name.toLowerCase(),
      bank_account_name: body.bank_account_name,
      partner_id: auth.partner_id,
      expires_at: expiresAt.toISOString(),
    });

    if (dbError) {
      logger.error('Failed to save withdrawal transaction', { error: dbError.message, transactionId });
      throw new Error('Failed to create withdrawal transaction');
    }

    logger.info('Withdrawal initiated', {
      transactionId,
      memo,
      amountUSDC: conversion.amount_usdc,
      amountIDR: conversion.amount_idr,
      bank: body.bank_name,
    });

    // Return withdrawal instructions
    const response: WithdrawResponse = {
      transaction_id: transactionId,
      amount_usdc: conversion.amount_usdc,
      amount_idr: conversion.amount_idr,
      exchange_rate: conversion.exchange_rate,
      fee_usdc: conversion.fee_usdc,
      stellar_address: anchorAddress,
      stellar_memo: memo,
      expires_at: expiresAt.toISOString(),
    };

    return successResponse(response, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
