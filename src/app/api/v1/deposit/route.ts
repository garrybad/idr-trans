// ============================================
// SANCA ANCHOR - Deposit (On-ramp) Endpoint
// ============================================

import { authenticate } from '@/middleware/auth';
import { checkRateLimit } from '@/middleware/rate-limit';
import { getSupabase } from '@/lib/supabase';
import { createSnapTransaction } from '@/lib/midtrans';
import { hasTrustline } from '@/lib/stellar';
import { calculateDeposit, validateDepositAmount } from '@/lib/exchange-rate';
import { errorResponse, successResponse, ValidationError } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import { v4 as uuidv4 } from 'uuid';
import type { DepositRequest, DepositResponse } from '@/types';

const logger = createLogger('Deposit');

/**
 * POST /api/v1/deposit
 * Initiate a deposit (on-ramp): User pays IDR → receives USDC.
 *
 * Request body:
 * {
 *   "amount_idr": 100000,
 *   "stellar_address": "GXXX..."
 * }
 */
export async function POST(request: Request) {
  try {
    // Authenticate
    const auth = await authenticate(request);
    checkRateLimit(auth.partner_id);

    // Parse request body
    const body = (await request.json()) as DepositRequest;

    // Validate required fields
    if (!body.amount_idr || !body.stellar_address) {
      throw new ValidationError('Missing required fields: amount_idr, stellar_address');
    }

    // Validate deposit amount
    const amountValidation = validateDepositAmount(body.amount_idr);
    if (!amountValidation.valid) {
      throw new ValidationError(amountValidation.message!);
    }

    // Verify Stellar address has USDC trustline
    const hasTrust = await hasTrustline(body.stellar_address);
    if (!hasTrust) {
      throw new ValidationError(
        'Destination Stellar address does not have a USDC trustline. ' +
        'Please add a USDC trustline before initiating a deposit.'
      );
    }

    // Calculate conversion
    const conversion = calculateDeposit(body.amount_idr);

    // Generate unique IDs
    const transactionId = uuidv4();
    const orderId = `SANCA-DEP-${Date.now()}-${transactionId.substring(0, 8)}`;

    // Set expiry (30 minutes for payment)
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

    // Create Midtrans Snap Transaction
    const snapResponse = await createSnapTransaction({
      transaction_details: {
        order_id: orderId,
        gross_amount: Math.round(body.amount_idr), // Midtrans requires integer for IDR
      },
      expiry: {
        duration: 30,
        unit: 'minute',
      },
    });

    // Save transaction to database
    const supabase = getSupabase();
    const { error: dbError } = await supabase.from('transactions').insert({
      id: transactionId,
      type: 'deposit',
      status: 'pending_payment',
      amount_idr: conversion.amount_idr,
      amount_usdc: conversion.amount_usdc,
      exchange_rate: conversion.exchange_rate,
      fee_idr: conversion.fee_idr,
      fee_usdc: conversion.fee_usdc,
      stellar_address: body.stellar_address,
      midtrans_order_id: orderId,
      midtrans_payment_type: 'snap',
      partner_id: auth.partner_id,
      metadata: {
        snap_token: snapResponse.token,
        redirect_url: snapResponse.redirect_url,
      },
      expires_at: expiresAt.toISOString(),
    });

    if (dbError) {
      logger.error('Failed to save transaction', { error: dbError.message, transactionId });
      throw new Error('Failed to create transaction');
    }

    logger.info('Deposit initiated via Snap', {
      transactionId,
      orderId,
      amountIDR: conversion.amount_idr,
      amountUSDC: conversion.amount_usdc,
    });

    // Return deposit response
    const response: DepositResponse = {
      transaction_id: transactionId,
      order_id: orderId,
      amount_idr: conversion.amount_idr,
      amount_usdc: conversion.amount_usdc,
      exchange_rate: conversion.exchange_rate,
      fee_idr: conversion.fee_idr,
      snap_token: snapResponse.token,
      redirect_url: snapResponse.redirect_url,
      expires_at: expiresAt.toISOString(),
    };

    return successResponse(response, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
