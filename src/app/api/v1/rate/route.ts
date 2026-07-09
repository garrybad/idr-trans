// ============================================
// SANCA ANCHOR - Exchange Rate Endpoint
// ============================================

import { getRate, calculateDeposit, calculateWithdraw } from '@/lib/exchange-rate';
import { successResponse, errorResponse } from '@/lib/errors';
import type { NextRequest } from 'next/server';

/**
 * GET /api/v1/rate
 * Returns current exchange rate and optionally calculates conversion.
 *
 * Query params:
 *  - amount_idr: Calculate deposit conversion (IDR → USDC)
 *  - amount_usdc: Calculate withdraw conversion (USDC → IDR)
 *
 * Public endpoint — no authentication required.
 */
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const amountIDR = searchParams.get('amount_idr');
    const amountUSDC = searchParams.get('amount_usdc');

    const rate = getRate();

    // If amount_idr is provided, calculate deposit conversion
    if (amountIDR) {
      const idr = parseFloat(amountIDR);
      if (isNaN(idr) || idr <= 0) {
        return Response.json(
          { success: false, error: 'VALIDATION_ERROR', message: 'Invalid amount_idr value' },
          { status: 400 }
        );
      }
      const conversion = calculateDeposit(idr);
      return successResponse({
        rate,
        conversion: {
          type: 'deposit',
          ...conversion,
        },
      });
    }

    // If amount_usdc is provided, calculate withdraw conversion
    if (amountUSDC) {
      const usdc = parseFloat(amountUSDC);
      if (isNaN(usdc) || usdc <= 0) {
        return Response.json(
          { success: false, error: 'VALIDATION_ERROR', message: 'Invalid amount_usdc value' },
          { status: 400 }
        );
      }
      const conversion = calculateWithdraw(usdc);
      return successResponse({
        rate,
        conversion: {
          type: 'withdraw',
          ...conversion,
        },
      });
    }

    // Return just the rate
    return successResponse({ rate });
  } catch (error) {
    return errorResponse(error);
  }
}
