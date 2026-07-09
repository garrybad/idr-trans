// ============================================
// SANCA ANCHOR - Stellar Watcher Cron Endpoint
// ============================================

import { processIncomingPayments } from '@/services/stellar-watcher';
import { errorResponse, successResponse } from '@/lib/errors';
import { createLogger } from '@/lib/logger';

const logger = createLogger('Cron:StellarWatcher');

/**
 * GET /api/cron/stellar-watcher
 * Cron endpoint to poll Stellar network for incoming USDC payments.
 * 
 * This should be called periodically (e.g., every 30 seconds) by:
 * - Vercel Cron Jobs
 * - External scheduler (cron, systemd timer, etc.)
 * - Manual invocation for testing
 * 
 * Optional: Protect with a secret header for production.
 */
export async function GET(request: Request) {
  try {
    // Optional: Verify cron secret
    const cronSecret = process.env.WEBHOOK_SECRET;
    if (cronSecret) {
      const authHeader = request.headers.get('authorization');
      if (authHeader !== `Bearer ${cronSecret}`) {
        return Response.json(
          { success: false, message: 'Unauthorized' },
          { status: 401 }
        );
      }
    }

    logger.info('Stellar watcher cron triggered');

    const result = await processIncomingPayments();

    logger.info('Stellar watcher cron completed', {
      processed: result.processed,
      errors: result.errors,
    });

    return successResponse({
      message: 'Stellar watcher executed',
      processed: result.processed,
      errors: result.errors,
      payments: result.payments,
    });
  } catch (error) {
    logger.error('Stellar watcher cron failed', { error: String(error) });
    return errorResponse(error);
  }
}
