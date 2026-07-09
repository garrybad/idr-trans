// ============================================
// SANCA ANCHOR - Transactions List Endpoint
// ============================================

import { authenticate } from '@/middleware/auth';
import { checkRateLimit } from '@/middleware/rate-limit';
import { getSupabase } from '@/lib/supabase';
import { errorResponse, successResponse } from '@/lib/errors';
import type { NextRequest } from 'next/server';

/**
 * GET /api/v1/transactions
 * List transactions for the authenticated partner.
 *
 * Query params:
 *  - type: 'deposit' | 'withdraw' (optional filter)
 *  - status: filter by status (optional)
 *  - limit: number of results (default 20, max 100)
 *  - offset: pagination offset (default 0)
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authenticate(request);
    checkRateLimit(auth.partner_id);

    const searchParams = request.nextUrl.searchParams;
    const type = searchParams.get('type');
    const status = searchParams.get('status');
    const limit = Math.min(parseInt(searchParams.get('limit') || '20', 10), 100);
    const offset = parseInt(searchParams.get('offset') || '0', 10);

    const supabase = getSupabase();

    let query = supabase
      .from('transactions')
      .select('*', { count: 'exact' })
      .eq('partner_id', auth.partner_id)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (type) {
      query = query.eq('type', type);
    }

    if (status) {
      query = query.eq('status', status);
    }

    const { data, error, count } = await query;

    if (error) {
      throw new Error(`Database error: ${error.message}`);
    }

    return successResponse({
      transactions: data || [],
      pagination: {
        total: count || 0,
        limit,
        offset,
        has_more: (count || 0) > offset + limit,
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
