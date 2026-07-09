// ============================================
// SANCA ANCHOR - Transaction Detail Endpoint
// ============================================

import { authenticate } from '@/middleware/auth';
import { checkRateLimit } from '@/middleware/rate-limit';
import { getSupabase } from '@/lib/supabase';
import { errorResponse, successResponse, NotFoundError } from '@/lib/errors';

/**
 * GET /api/v1/transactions/[id]
 * Get a single transaction by ID.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticate(request);
    checkRateLimit(auth.partner_id);

    const { id } = await params;

    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('id', id)
      .eq('partner_id', auth.partner_id)
      .single();

    if (error || !data) {
      throw new NotFoundError('Transaction');
    }

    return successResponse(data);
  } catch (error) {
    return errorResponse(error);
  }
}
