// ============================================
// SANCA ANCHOR - Midtrans Integration
// ============================================

import { createLogger } from './logger';
import { MidtransError } from './errors';
import type { MidtransChargeParams, MidtransNotification } from '@/types';
import crypto from 'crypto';

const logger = createLogger('Midtrans');

// --- Midtrans Client Configuration ---

function getConfig() {
  const serverKey = process.env.MIDTRANS_SERVER_KEY;
  const clientKey = process.env.MIDTRANS_CLIENT_KEY;
  const isProduction = process.env.MIDTRANS_IS_PRODUCTION === 'true';

  if (!serverKey) {
    throw new MidtransError('MIDTRANS_SERVER_KEY is not configured');
  }

  const baseUrl = isProduction
    ? 'https://api.midtrans.com/v2'
    : 'https://api.sandbox.midtrans.com/v2';

  return { serverKey, clientKey, isProduction, baseUrl };
}

function getAuthHeader(): string {
  const { serverKey } = getConfig();
  return 'Basic ' + Buffer.from(serverKey + ':').toString('base64');
}

// --- Core API Functions ---

/**
 * Create a payment charge via Midtrans Core API.
 * Supports: bank_transfer (VA), qris, echannel (Mandiri Bill)
 */
export async function createCharge(params: MidtransChargeParams): Promise<Record<string, unknown>> {
  const { baseUrl } = getConfig();

  logger.info('Creating Midtrans charge', {
    orderId: params.transaction_details.order_id,
    paymentType: params.payment_type,
    amount: params.transaction_details.gross_amount,
  });

  try {
    const response = await fetch(`${baseUrl}/charge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Authorization': getAuthHeader(),
      },
      body: JSON.stringify(params),
    });

    const data = await response.json();

    if (!response.ok || data.status_code >= '400') {
      logger.error('Midtrans charge failed', {
        statusCode: data.status_code,
        statusMessage: data.status_message,
      });
      throw new MidtransError(
        data.status_message || `Charge failed with status ${data.status_code}`
      );
    }

    logger.info('Midtrans charge created successfully', {
      orderId: params.transaction_details.order_id,
      transactionId: data.transaction_id,
      transactionStatus: data.transaction_status,
    });

    return data;
  } catch (error) {
    if (error instanceof MidtransError) throw error;
    logger.error('Midtrans charge error', { error: String(error) });
    throw new MidtransError(`Failed to create charge: ${error}`);
  }
}

/**
 * Create a Snap transaction.
 * Returns a token and redirect URL.
 */
export async function createSnapTransaction(params: {
  transaction_details: {
    order_id: string;
    gross_amount: number;
  };
  credit_card?: {
    secure: boolean;
  };
  expiry?: {
    start_time?: string;
    duration: number;
    unit: string;
  };
}): Promise<{ token: string; redirect_url: string }> {
  const { serverKey, isProduction } = getConfig();
  const baseUrl = isProduction
    ? 'https://app.midtrans.com/snap/v1/transactions'
    : 'https://app.sandbox.midtrans.com/snap/v1/transactions';

  logger.info('Creating Midtrans Snap transaction', {
    orderId: params.transaction_details.order_id,
    amount: params.transaction_details.gross_amount,
  });

  try {
    const response = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Authorization': 'Basic ' + Buffer.from(serverKey + ':').toString('base64'),
      },
      body: JSON.stringify(params),
    });

    const data = await response.json();

    if (!response.ok) {
      logger.error('Midtrans Snap creation failed', { error: data });
      throw new MidtransError(data.error_messages?.[0] || 'Failed to create Snap transaction');
    }

    logger.info('Midtrans Snap transaction created', {
      orderId: params.transaction_details.order_id,
    });

    return data as { token: string; redirect_url: string };
  } catch (error) {
    if (error instanceof MidtransError) throw error;
    logger.error('Midtrans Snap error', { error: String(error) });
    throw new MidtransError(`Failed to create Snap transaction: ${error}`);
  }
}

/**
 * Verify Midtrans webhook notification signature.
 * Signature: SHA512(order_id + status_code + gross_amount + ServerKey)
 */
export function verifySignature(notification: MidtransNotification): boolean {
  const { serverKey } = getConfig();

  const signatureInput =
    notification.order_id +
    notification.status_code +
    notification.gross_amount +
    serverKey;

  const expectedSignature = crypto
    .createHash('sha512')
    .update(signatureInput)
    .digest('hex');

  const isValid = expectedSignature === notification.signature_key;

  if (!isValid) {
    logger.warn('Invalid Midtrans signature', {
      orderId: notification.order_id,
    });
  }

  return isValid;
}

/**
 * Get transaction status from Midtrans.
 */
export async function getTransactionStatus(orderId: string): Promise<Record<string, unknown>> {
  const { baseUrl } = getConfig();

  try {
    const response = await fetch(`${baseUrl}/${orderId}/status`, {
      method: 'GET',
      headers: {
        'Accept': 'application/json',
        'Authorization': getAuthHeader(),
      },
    });

    const data = await response.json();

    if (!response.ok) {
      throw new MidtransError(
        data.status_message || `Status check failed for order ${orderId}`
      );
    }

    return data;
  } catch (error) {
    if (error instanceof MidtransError) throw error;
    logger.error('Midtrans status check error', { orderId, error: String(error) });
    throw new MidtransError(`Failed to get status: ${error}`);
  }
}

// --- IRIS Disbursement (Off-ramp) ---

function getIrisConfig() {
  const apiKey = process.env.MIDTRANS_IRIS_API_KEY;
  const isProduction = process.env.MIDTRANS_IS_PRODUCTION === 'true';

  const baseUrl = isProduction
    ? 'https://app.midtrans.com/iris/api/v1'
    : 'https://app.sandbox.midtrans.com/iris/api/v1';

  return { apiKey, baseUrl };
}

/**
 * Create a bank disbursement via Midtrans IRIS.
 * For off-ramp: send IDR to user's bank account.
 */
export async function createDisbursement(params: {
  amount: number;
  bankAccountNumber: string;
  bankName: string;
  bankAccountName: string;
  referenceNo: string;
  notes?: string;
}): Promise<Record<string, unknown>> {
  const { apiKey, baseUrl } = getIrisConfig();

  if (!apiKey) {
    logger.warn('IRIS API key not configured — disbursement will be queued for manual processing');
    return {
      status: 'queued',
      message: 'IRIS not configured. Disbursement queued for manual processing.',
      reference_no: params.referenceNo,
    };
  }

  logger.info('Creating IRIS disbursement', {
    referenceNo: params.referenceNo,
    amount: params.amount,
    bank: params.bankName,
  });

  try {
    const response = await fetch(`${baseUrl}/payouts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Authorization': 'Basic ' + Buffer.from(apiKey + ':').toString('base64'),
      },
      body: JSON.stringify({
        payouts: [
          {
            beneficiary_name: params.bankAccountName,
            beneficiary_account: params.bankAccountNumber,
            beneficiary_bank: params.bankName,
            amount: params.amount.toString(),
            notes: params.notes || `Sanca Anchor Withdrawal - ${params.referenceNo}`,
          },
        ],
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new MidtransError(data.error_message || 'IRIS disbursement failed');
    }

    logger.info('IRIS disbursement created', {
      referenceNo: params.referenceNo,
      payoutId: data.payouts?.[0]?.reference_no,
    });

    return data;
  } catch (error) {
    if (error instanceof MidtransError) throw error;
    logger.error('IRIS disbursement error', { error: String(error) });
    throw new MidtransError(`Disbursement failed: ${error}`);
  }
}

/**
 * Extract payment info from Midtrans charge response.
 * Normalizes the different response formats for VA, QRIS, etc.
 */
export function extractPaymentInfo(chargeResponse: Record<string, unknown>): Record<string, unknown> {
  const paymentType = chargeResponse.payment_type as string;
  const result: Record<string, unknown> = {
    payment_type: paymentType,
    transaction_status: chargeResponse.transaction_status,
    gross_amount: chargeResponse.gross_amount,
  };

  // Bank Transfer (VA)
  if (paymentType === 'bank_transfer') {
    const vaNumbers = chargeResponse.va_numbers as Array<{ bank: string; va_number: string }>;
    if (vaNumbers && vaNumbers.length > 0) {
      result.bank = vaNumbers[0].bank;
      result.va_number = vaNumbers[0].va_number;
    }
    // Permata VA
    if (chargeResponse.permata_va_number) {
      result.bank = 'permata';
      result.va_number = chargeResponse.permata_va_number;
    }
  }

  // QRIS
  if (paymentType === 'qris') {
    const actions = chargeResponse.actions as Array<{ name: string; url: string }>;
    if (actions) {
      const generateAction = actions.find((a) => a.name === 'generate-qr-code');
      if (generateAction) {
        result.qr_string = generateAction.url;
      }
    }
  }

  // E-channel (Mandiri Bill)
  if (paymentType === 'echannel') {
    result.bill_key = chargeResponse.bill_key;
    result.biller_code = chargeResponse.biller_code;
  }

  return result;
}
