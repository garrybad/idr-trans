// ============================================
// SANCA ANCHOR - Error Handling
// ============================================

import type { ApiResponse } from '@/types';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode: number = 500, code: string = 'INTERNAL_ERROR') {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(message, 400, 'VALIDATION_ERROR');
    this.name = 'ValidationError';
  }
}

export class AuthenticationError extends AppError {
  constructor(message: string = 'Authentication required') {
    super(message, 401, 'AUTHENTICATION_ERROR');
    this.name = 'AuthenticationError';
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string = 'Resource') {
    super(`${resource} not found`, 404, 'NOT_FOUND');
    this.name = 'NotFoundError';
  }
}

export class RateLimitError extends AppError {
  constructor() {
    super('Rate limit exceeded', 429, 'RATE_LIMIT_EXCEEDED');
    this.name = 'RateLimitError';
  }
}

export class InsufficientBalanceError extends AppError {
  constructor(message: string = 'Insufficient balance') {
    super(message, 400, 'INSUFFICIENT_BALANCE');
    this.name = 'InsufficientBalanceError';
  }
}

export class StellarError extends AppError {
  constructor(message: string) {
    super(message, 502, 'STELLAR_ERROR');
    this.name = 'StellarError';
  }
}

export class MidtransError extends AppError {
  constructor(message: string) {
    super(message, 502, 'MIDTRANS_ERROR');
    this.name = 'MidtransError';
  }
}

/**
 * Create a standardized error JSON response
 */
export function errorResponse(error: unknown): Response {
  if (error instanceof AppError) {
    const body: ApiResponse = {
      success: false,
      error: error.code,
      message: error.message,
    };
    return Response.json(body, { status: error.statusCode });
  }

  // Unknown error
  console.error('Unhandled error:', error);
  const body: ApiResponse = {
    success: false,
    error: 'INTERNAL_ERROR',
    message: 'An unexpected error occurred',
  };
  return Response.json(body, { status: 500 });
}

/**
 * Create a standardized success JSON response
 */
export function successResponse<T>(data: T, status: number = 200): Response {
  const body: ApiResponse<T> = {
    success: true,
    data,
  };
  return Response.json(body, { status });
}
