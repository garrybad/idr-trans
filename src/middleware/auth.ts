// ============================================
// SANCA ANCHOR - Authentication Middleware
// ============================================

import { getSupabase } from '@/lib/supabase';
import { createLogger } from '@/lib/logger';
import { AuthenticationError } from '@/lib/errors';
import type { AuthContext } from '@/types';
import crypto from 'crypto';

const logger = createLogger('Auth');

/**
 * Hash an API key for comparison with stored hashes.
 */
export function hashApiKey(apiKey: string): string {
  return crypto.createHash('sha256').update(apiKey).digest('hex');
}

/**
 * Generate a new API key for a partner.
 */
export function generateApiKey(): string {
  return `sanca_${crypto.randomBytes(32).toString('hex')}`;
}

/**
 * Authenticate a request using API Key or JWT.
 *
 * Supports:
 * - API Key: `X-API-Key: sanca_xxx` header
 * - JWT: `Authorization: Bearer <token>` header (Supabase JWT)
 */
export async function authenticate(request: Request): Promise<AuthContext> {
  // Try API Key first
  const apiKey = request.headers.get('x-api-key');
  if (apiKey) {
    return authenticateApiKey(apiKey);
  }

  // Try JWT (Bearer token)
  const authHeader = request.headers.get('authorization');
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.substring(7);
    return authenticateJWT(token);
  }

  throw new AuthenticationError('Missing authentication. Provide X-API-Key or Authorization: Bearer <token>');
}

/**
 * Authenticate using API Key.
 */
async function authenticateApiKey(apiKey: string): Promise<AuthContext> {
  const supabase = getSupabase();
  const keyHash = hashApiKey(apiKey);

  const { data: partner, error } = await supabase
    .from('partners')
    .select('id, name, is_active')
    .eq('api_key_hash', keyHash)
    .single();

  if (error || !partner) {
    logger.warn('Invalid API key attempt');
    throw new AuthenticationError('Invalid API key');
  }

  if (!partner.is_active) {
    logger.warn('Inactive partner attempted access', { partnerId: partner.id });
    throw new AuthenticationError('Partner account is inactive');
  }

  logger.debug('API key authenticated', { partnerId: partner.id, partnerName: partner.name });

  return {
    partner_id: partner.id,
    partner_name: partner.name,
    auth_type: 'api_key',
  };
}

/**
 * Authenticate using Supabase JWT.
 */
async function authenticateJWT(token: string): Promise<AuthContext> {
  const supabase = getSupabase();

  // Verify the JWT with Supabase
  const { data: { user }, error } = await supabase.auth.getUser(token);

  if (error || !user) {
    logger.warn('Invalid JWT attempt');
    throw new AuthenticationError('Invalid or expired token');
  }

  // Look up the partner associated with this user
  const { data: partner, error: partnerError } = await supabase
    .from('partners')
    .select('id, name, is_active')
    .eq('id', user.id)
    .single();

  if (partnerError || !partner) {
    logger.warn('JWT user has no partner record', { userId: user.id });
    throw new AuthenticationError('No partner account associated with this user');
  }

  if (!partner.is_active) {
    throw new AuthenticationError('Partner account is inactive');
  }

  logger.debug('JWT authenticated', { partnerId: partner.id });

  return {
    partner_id: partner.id,
    partner_name: partner.name,
    auth_type: 'jwt',
  };
}
