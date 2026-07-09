// ============================================
// SANCA ANCHOR - Info Endpoint
// ============================================

import { getInfo } from '@/lib/exchange-rate';
import { successResponse, errorResponse } from '@/lib/errors';

/**
 * GET /api/v1/info
 * Returns anchor information: supported assets, payment methods, limits, fees.
 * Public endpoint — no authentication required.
 */
export async function GET() {
  try {
    const info = getInfo();
    return successResponse(info);
  } catch (error) {
    return errorResponse(error);
  }
}
