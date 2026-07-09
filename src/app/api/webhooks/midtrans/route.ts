// ============================================
// SANCA ANCHOR - Midtrans Webhook Handler
// ============================================

import { getSupabase } from '@/lib/supabase';
import { verifySignature } from '@/lib/midtrans';
import { sendUSDC } from '@/lib/stellar';
import { errorResponse } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import type { MidtransNotification } from '@/types';

const logger = createLogger('Webhook:Midtrans');

/**
 * POST /api/webhooks/midtrans
 * Handle Midtrans payment notifications.
 *
 * Flow:
 * 1. Verify signature
 * 2. Check idempotency (skip if already processed)
 * 3. Update transaction status based on payment status
 * 4. If payment settled → trigger Stellar USDC transfer
 */
export async function POST(request: Request) {
  try {
    const notification = (await request.json()) as MidtransNotification;

    logger.info('Received Midtrans notification', {
      orderId: notification.order_id,
      transactionStatus: notification.transaction_status,
      paymentType: notification.payment_type,
    });

    // 1. Verify signature
    const isValid = verifySignature(notification);
    if (!isValid) {
      logger.error('Invalid signature', { orderId: notification.order_id });
      return Response.json(
        { success: false, message: 'Invalid signature' },
        { status: 403 }
      );
    }

    const supabase = getSupabase();

    // 2. Check idempotency — prevent duplicate processing
    const { data: existingEvent } = await supabase
      .from('webhook_events')
      .select('id')
      .eq('source', 'midtrans')
      .eq('event_type', notification.transaction_status)
      .eq('payload->>order_id', notification.order_id)
      .eq('processed', true)
      .single();

    if (existingEvent) {
      logger.info('Duplicate webhook — already processed', {
        orderId: notification.order_id,
        status: notification.transaction_status,
      });
      return Response.json({ success: true, message: 'Already processed' });
    }

    // 3. Log the webhook event
    const { data: webhookEvent } = await supabase
      .from('webhook_events')
      .insert({
        source: 'midtrans',
        event_type: notification.transaction_status,
        payload: notification as unknown as Record<string, unknown>,
        processed: false,
      })
      .select('id')
      .single();

    // 4. Find the associated transaction
    const { data: transaction, error: txError } = await supabase
      .from('transactions')
      .select('*')
      .eq('midtrans_order_id', notification.order_id)
      .single();

    if (txError || !transaction) {
      logger.error('Transaction not found for order', { orderId: notification.order_id });
      // Still return 200 to prevent Midtrans from retrying
      return Response.json({ success: true, message: 'Transaction not found' });
    }

    // Update webhook event with transaction_id
    if (webhookEvent) {
      await supabase
        .from('webhook_events')
        .update({ transaction_id: transaction.id })
        .eq('id', webhookEvent.id);
    }

    // 5. Process based on transaction status
    const transactionStatus = notification.transaction_status;
    const fraudStatus = notification.fraud_status;

    if (transactionStatus === 'settlement' || 
        (transactionStatus === 'capture' && fraudStatus === 'accept')) {
      // Payment successful — process deposit
      await handlePaymentSuccess(supabase, transaction, notification);
    } else if (['cancel', 'deny', 'expire'].includes(transactionStatus)) {
      // Payment failed
      await handlePaymentFailed(supabase, transaction, notification);
    } else if (transactionStatus === 'pending') {
      // Payment still pending — no action needed
      logger.info('Payment still pending', { orderId: notification.order_id });
    }

    // Mark webhook event as processed
    if (webhookEvent) {
      await supabase
        .from('webhook_events')
        .update({ processed: true })
        .eq('id', webhookEvent.id);
    }

    return Response.json({ success: true, message: 'Notification processed' });
  } catch (error) {
    logger.error('Webhook processing error', { error: String(error) });
    // Return 200 to prevent Midtrans from retrying on our errors
    return Response.json({ success: true, message: 'Error logged' });
  }
}

/**
 * Handle successful payment — send USDC to user's Stellar wallet.
 */
async function handlePaymentSuccess(
  supabase: ReturnType<typeof getSupabase>,
  transaction: Record<string, unknown>,
  notification: MidtransNotification
) {
  const transactionId = transaction.id as string;
  const stellarAddress = transaction.stellar_address as string;
  const amountUSDC = transaction.amount_usdc as number;

  logger.info('Payment settled — initiating Stellar transfer', {
    transactionId,
    stellarAddress,
    amountUSDC,
  });

  // Update status to payment_received
  await supabase
    .from('transactions')
    .update({
      status: 'payment_received',
      midtrans_transaction_id: notification.transaction_id,
    })
    .eq('id', transactionId);

  try {
    // Update status to processing_stellar
    await supabase
      .from('transactions')
      .update({ status: 'processing_stellar' })
      .eq('id', transactionId);

    // Send USDC to user's Stellar address
    const stellarResult = await sendUSDC(
      stellarAddress,
      amountUSDC.toFixed(7)
    );

    // Update status to completed
    await supabase
      .from('transactions')
      .update({
        status: 'completed',
        stellar_tx_hash: stellarResult.hash,
      })
      .eq('id', transactionId);

    logger.info('Deposit completed — USDC sent', {
      transactionId,
      stellarTxHash: stellarResult.hash,
    });

    // Notify partner via webhook (if configured)
    await notifyPartner(supabase, transaction);

  } catch (error) {
    logger.error('Stellar transfer failed', {
      transactionId,
      error: String(error),
    });

    await supabase
      .from('transactions')
      .update({
        status: 'failed',
        error_message: `Stellar transfer failed: ${error}`,
      })
      .eq('id', transactionId);
  }
}

/**
 * Handle failed payment — mark transaction as failed.
 */
async function handlePaymentFailed(
  supabase: ReturnType<typeof getSupabase>,
  transaction: Record<string, unknown>,
  notification: MidtransNotification
) {
  const transactionId = transaction.id as string;

  logger.info('Payment failed', {
    transactionId,
    status: notification.transaction_status,
  });

  await supabase
    .from('transactions')
    .update({
      status: notification.transaction_status === 'expire' ? 'expired' : 'failed',
      error_message: `Payment ${notification.transaction_status}: ${notification.status_message}`,
    })
    .eq('id', transactionId);

  // Notify partner
  await notifyPartner(supabase, transaction);
}

/**
 * Notify the partner about a transaction status change via their webhook URL.
 */
async function notifyPartner(
  supabase: ReturnType<typeof getSupabase>,
  transaction: Record<string, unknown>
) {
  try {
    const partnerId = transaction.partner_id as string;

    const { data: partner } = await supabase
      .from('partners')
      .select('webhook_url')
      .eq('id', partnerId)
      .single();

    if (!partner?.webhook_url) return;

    // Fetch updated transaction
    const { data: updatedTx } = await supabase
      .from('transactions')
      .select('*')
      .eq('id', transaction.id as string)
      .single();

    if (!updatedTx) return;

    // Send webhook to partner
    await fetch(partner.webhook_url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'transaction.updated',
        data: updatedTx,
      }),
    });

    logger.info('Partner notified', {
      partnerId,
      transactionId: transaction.id,
    });
  } catch (error) {
    logger.error('Failed to notify partner', { error: String(error) });
  }
}
