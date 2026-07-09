// ============================================
// SANCA ANCHOR - Rate Limiting Middleware
// ============================================

import { RateLimitError } from '@/lib/errors';
import { createLogger } from '@/lib/logger';

const logger = createLogger('RateLimit');

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

// In-memory store for rate limiting
// In production, use Redis or similar
const rateLimitStore = new Map<string, RateLimitEntry>();

// Configuration
const WINDOW_MS = 60 * 1000; // 1 minute window
const MAX_REQUESTS = 60; // 60 requests per minute per partner

/**
 * Check rate limit for a given identifier (partner_id or IP).
 * Throws RateLimitError if limit exceeded.
 */
export function checkRateLimit(identifier: string): void {
  const now = Date.now();
  const entry = rateLimitStore.get(identifier);

  if (!entry || now > entry.resetAt) {
    // New window
    rateLimitStore.set(identifier, {
      count: 1,
      resetAt: now + WINDOW_MS,
    });
    return;
  }

  entry.count++;

  if (entry.count > MAX_REQUESTS) {
    logger.warn('Rate limit exceeded', { identifier, count: entry.count });
    throw new RateLimitError();
  }
}

/**
 * Clean up expired entries periodically.
 */
export function cleanupRateLimitStore(): void {
  const now = Date.now();
  for (const [key, entry] of rateLimitStore) {
    if (now > entry.resetAt) {
      rateLimitStore.delete(key);
    }
  }
}

// Clean up every 5 minutes
if (typeof setInterval !== 'undefined') {
  setInterval(cleanupRateLimitStore, 5 * 60 * 1000);
}
