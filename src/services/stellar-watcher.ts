// ============================================
// SANCA ANCHOR - Stellar Payment Watcher Service
// ============================================

import { getSupabase } from '@/lib/supabase';
import { getIncomingPayments, getTransactionMemo, getUSDCAsset } from '@/lib/stellar';
import { createDisbursement } from '@/lib/midtrans';
import { createLogger } from '@/lib/logger';
import type { StellarPayment } from '@/types';

const logger = createLogger('StellarWatcher');

/**
 * Process incoming Stellar payments to the anchor address.
 * Matches USDC payments with pending withdrawal transactions by memo.
 *
 * Flow:
 * 1. Get the last cursor from DB
 * 2. Fetch new payments from Horizon
 * 3. Filter for USDC payments
 * 4. Match memo to pending withdrawal transactions
 * 5. Trigger bank disbursement via IRIS
 * 6. Update cursor
 */
export async function processIncomingPayments(): Promise<{
  processed: number;
  errors: number;
  payments: StellarPayment[];
}> {
  const supabase = getSupabase();
  const usdc = getUSDCAsset();
  let processed = 0;
  let errors = 0;
  const processedPayments: StellarPayment[] = [];

  try {
    // 1. Get last cursor
    const { data: cursorData } = await supabase
      .from('stellar_cursor')
      .select('last_paging_token')
      .eq('id', 'default')
      .single();

    const cursor = cursorData?.last_paging_token || 'now';

    logger.info('Checking for incoming payments', { cursor });

    // 2. Fetch new payments
    const payments = await getIncomingPayments(cursor, 50);

    if (payments.length === 0) {
      logger.debug('No new payments found');
      return { processed: 0, errors: 0, payments: [] };
    }

    logger.info(`Found ${payments.length} new payment(s)`);

    // 3. Process each payment
    for (const payment of payments) {
      try {
        // Only process USDC payments
        if (
          !('asset_code' in payment) ||
          payment.asset_code !== usdc.code ||
          !('asset_issuer' in payment) ||
          payment.asset_issuer !== usdc.issuer
        ) {
          logger.debug('Skipping non-USDC payment', { id: payment.id });
          continue;
        }

        // Get the memo from the parent transaction
        const txHash = payment.transaction_hash;
        const { memo, memo_type } = await getTransactionMemo(txHash);

        if (!memo || memo_type !== 'text') {
          logger.debug('Skipping payment without text memo', { id: payment.id });
          continue;
        }

        logger.info('Processing USDC payment', {
          paymentId: payment.id,
          from: 'from' in payment ? payment.from : 'unknown',
          amount: payment.amount,
          memo,
          txHash,
        });

        // 4. Match memo to pending withdrawal
        const { data: transaction, error: txError } = await supabase
          .from('transactions')
          .select('*')
          .eq('type', 'withdraw')
          .eq('status', 'pending_payment')
          .eq('stellar_memo', memo.toUpperCase())
          .single();

        if (txError || !transaction) {
          logger.warn('No matching withdrawal for memo', { memo });

          // Log as unmatched webhook event
          await supabase.from('webhook_events').insert({
            source: 'stellar',
            event_type: 'payment_unmatched',
            payload: {
              payment_id: payment.id,
              from: 'from' in payment ? payment.from : 'unknown',
              amount: payment.amount,
              memo,
              tx_hash: txHash,
            } as Record<string, unknown>,
            processed: false,
          });

          continue;
        }

        // Verify amount matches (with small tolerance for rounding)
        const expectedAmount = parseFloat(transaction.amount_usdc);
        const receivedAmount = parseFloat(payment.amount);
        const tolerance = 0.0000001; // 1 stroop

        if (Math.abs(receivedAmount - expectedAmount) > tolerance) {
          logger.warn('Amount mismatch', {
            transactionId: transaction.id,
            expected: expectedAmount,
            received: receivedAmount,
          });

          await supabase
            .from('transactions')
            .update({
              status: 'failed',
              error_message: `Amount mismatch: expected ${expectedAmount} USDC, received ${receivedAmount} USDC`,
              stellar_tx_hash: txHash,
            })
            .eq('id', transaction.id);

          errors++;
          continue;
        }

        // 5. Payment received — update status
        await supabase
          .from('transactions')
          .update({
            status: 'payment_received',
            stellar_tx_hash: txHash,
          })
          .eq('id', transaction.id);

        // Log webhook event
        await supabase.from('webhook_events').insert({
          source: 'stellar',
          event_type: 'payment_received',
          payload: {
            payment_id: payment.id,
            from: 'from' in payment ? payment.from : 'unknown',
            amount: payment.amount,
            memo,
            tx_hash: txHash,
          } as Record<string, unknown>,
          transaction_id: transaction.id,
          processed: true,
        });

        // 6. Trigger bank disbursement
        await supabase
          .from('transactions')
          .update({ status: 'processing_disbursement' })
          .eq('id', transaction.id);

        try {
          const disbursementResult = await createDisbursement({
            amount: transaction.amount_idr,
            bankAccountNumber: transaction.bank_account_number,
            bankName: transaction.bank_name,
            bankAccountName: transaction.bank_account_name,
            referenceNo: transaction.id,
            notes: `Sanca Anchor Withdrawal - ${transaction.id}`,
          });

          const irisStatus = (disbursementResult.status as string) || 'unknown';

          if (irisStatus === 'queued') {
            // IRIS not configured — manual processing needed
            await supabase
              .from('transactions')
              .update({
                status: 'processing_disbursement',
                metadata: {
                  ...(transaction.metadata as Record<string, unknown> || {}),
                  iris_response: disbursementResult,
                  note: 'IRIS not configured — awaiting manual bank transfer',
                },
              })
              .eq('id', transaction.id);
          } else {
            // IRIS disbursement created
            await supabase
              .from('transactions')
              .update({
                status: 'completed',
                iris_payout_id: (disbursementResult.payouts as Array<Record<string, unknown>>)?.[0]?.reference_no as string || null,
              })
              .eq('id', transaction.id);
          }

          processed++;
          processedPayments.push({
            id: payment.id,
            transaction_hash: txHash,
            from: 'from' in payment ? (payment.from as string) : 'unknown',
            to: 'to' in payment ? (payment.to as string) : 'unknown',
            asset_code: usdc.code,
            asset_issuer: usdc.issuer!,
            amount: payment.amount,
            memo,
            created_at: payment.created_at,
          });

        } catch (disbursementError) {
          logger.error('Disbursement failed', {
            transactionId: transaction.id,
            error: String(disbursementError),
          });

          await supabase
            .from('transactions')
            .update({
              status: 'failed',
              error_message: `Disbursement failed: ${disbursementError}`,
            })
            .eq('id', transaction.id);

          errors++;
        }

      } catch (paymentError) {
        logger.error('Error processing payment', {
          paymentId: payment.id,
          error: String(paymentError),
        });
        errors++;
      }

      // Update cursor after each payment (even if it failed)
      await supabase
        .from('stellar_cursor')
        .update({ last_paging_token: payment.paging_token })
        .eq('id', 'default');
    }

    logger.info('Payment processing complete', { processed, errors });
    return { processed, errors, payments: processedPayments };

  } catch (error) {
    logger.error('Stellar watcher error', { error: String(error) });
    throw error;
  }
}
