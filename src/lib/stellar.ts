// ============================================
// SANCA ANCHOR - Stellar Integration
// ============================================

import * as StellarSdk from '@stellar/stellar-sdk';
import { createLogger } from './logger';
import { StellarError } from './errors';

const logger = createLogger('Stellar');

// --- Configuration ---

function getConfig() {
  const network = process.env.STELLAR_NETWORK || 'testnet';
  const secretKey = process.env.STELLAR_SECRET_KEY;
  const publicKey = process.env.STELLAR_PUBLIC_KEY;
  const horizonUrl =
    process.env.STELLAR_HORIZON_URL ||
    (network === 'testnet'
      ? 'https://horizon-testnet.stellar.org'
      : 'https://horizon.stellar.org');

  const usdcIssuer =
    network === 'testnet'
      ? process.env.USDC_ISSUER_TESTNET || 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'
      : process.env.USDC_ISSUER_MAINNET || 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

  const assetCode = process.env.USDC_ASSET_CODE || 'USDC';
  const networkPassphrase =
    network === 'testnet'
      ? StellarSdk.Networks.TESTNET
      : StellarSdk.Networks.PUBLIC;

  return {
    network,
    secretKey,
    publicKey,
    horizonUrl,
    usdcIssuer,
    assetCode,
    networkPassphrase,
  };
}

/**
 * Get the Horizon server instance.
 */
function getServer(): StellarSdk.Horizon.Server {
  const { horizonUrl } = getConfig();
  return new StellarSdk.Horizon.Server(horizonUrl);
}

/**
 * Get the USDC asset object.
 */
export function getUSDCAsset(): StellarSdk.Asset {
  const { assetCode, usdcIssuer } = getConfig();
  return new StellarSdk.Asset(assetCode, usdcIssuer);
}

/**
 * Get the anchor's Stellar public key.
 */
export function getAnchorPublicKey(): string {
  const { publicKey } = getConfig();
  if (!publicKey) {
    throw new StellarError('STELLAR_PUBLIC_KEY is not configured');
  }
  return publicKey;
}

// --- Account Operations ---

/**
 * Check if a Stellar account exists and load its details.
 */
export async function getAccountInfo(
  publicKey: string
) {
  const server = getServer();
  try {
    const account = await server.loadAccount(publicKey);
    return account;
  } catch (error) {
    if (error instanceof StellarSdk.NotFoundError) {
      throw new StellarError(`Stellar account ${publicKey} not found or not activated`);
    }
    throw new StellarError(`Failed to load account: ${error}`);
  }
}

/**
 * Check if an account has a USDC trustline.
 */
export async function hasTrustline(publicKey: string): Promise<boolean> {
  try {
    const account = await getAccountInfo(publicKey);
    const usdc = getUSDCAsset();

    return account.balances.some(
      (balance) =>
        'asset_code' in balance &&
        balance.asset_code === usdc.code &&
        'asset_issuer' in balance &&
        balance.asset_issuer === usdc.issuer
    );
  } catch {
    return false;
  }
}

/**
 * Get USDC balance for an account.
 */
export async function getUSDCBalance(publicKey: string): Promise<string> {
  const account = await getAccountInfo(publicKey);
  const usdc = getUSDCAsset();

  const usdcBalance = account.balances.find(
    (balance) =>
      'asset_code' in balance &&
      balance.asset_code === usdc.code &&
      'asset_issuer' in balance &&
      balance.asset_issuer === usdc.issuer
  );

  return usdcBalance ? usdcBalance.balance : '0';
}

// --- Transaction Operations ---

/**
 * Send USDC from the anchor's wallet to a destination address.
 * Used in deposit flow (on-ramp): after payment confirmed, send USDC to user.
 */
export async function sendUSDC(
  destination: string,
  amount: string,
  memo?: string
): Promise<StellarSdk.Horizon.HorizonApi.SubmitTransactionResponse> {
  const { secretKey, networkPassphrase } = getConfig();
  const server = getServer();
  const usdc = getUSDCAsset();

  if (!secretKey) {
    throw new StellarError('STELLAR_SECRET_KEY is not configured');
  }

  logger.info('Sending USDC', {
    destination,
    amount,
    memo: memo || 'none',
  });

  try {
    // Verify destination has trustline
    const hasTrust = await hasTrustline(destination);
    if (!hasTrust) {
      throw new StellarError(
        `Destination ${destination} does not have a USDC trustline. ` +
        `The recipient must add a trustline to ${usdc.code}:${usdc.issuer} before receiving USDC.`
      );
    }

    const sourceKeypair = StellarSdk.Keypair.fromSecret(secretKey);
    const sourceAccount = await server.loadAccount(sourceKeypair.publicKey());

    const transactionBuilder = new StellarSdk.TransactionBuilder(sourceAccount, {
      fee: (await server.fetchBaseFee()).toString(),
      networkPassphrase,
    });

    // Add payment operation
    transactionBuilder.addOperation(
      StellarSdk.Operation.payment({
        destination,
        asset: usdc,
        amount, // USDC amount as string (e.g., "10.0000000")
      })
    );

    // Add memo if provided
    if (memo) {
      transactionBuilder.addMemo(StellarSdk.Memo.text(memo));
    }

    const transaction = transactionBuilder.setTimeout(30).build();
    transaction.sign(sourceKeypair);

    const result = await server.submitTransaction(transaction);

    logger.info('USDC sent successfully', {
      hash: result.hash,
      destination,
      amount,
    });

    return result;
  } catch (error) {
    if (error instanceof StellarError) throw error;
    logger.error('Failed to send USDC', {
      destination,
      amount,
      error: String(error),
    });
    throw new StellarError(`Failed to send USDC: ${error}`);
  }
}

// --- Payment Monitoring ---

/**
 * Get recent payments to the anchor's account.
 * Used to detect incoming USDC payments for withdrawals.
 */
export async function getIncomingPayments(
  cursor?: string,
  limit: number = 20
): Promise<StellarSdk.Horizon.ServerApi.PaymentOperationRecord[]> {
  const server = getServer();
  const anchorPubkey = getAnchorPublicKey();

  try {
    let callBuilder = server
      .payments()
      .forAccount(anchorPubkey)
      .order('asc')
      .limit(limit);

    if (cursor && cursor !== 'now') {
      callBuilder = callBuilder.cursor(cursor);
    }

    const response = await callBuilder.call();

    // Filter for payment operations only (not create_account, etc.)
    const payments = response.records.filter(
      (record) => record.type === 'payment'
    ) as StellarSdk.Horizon.ServerApi.PaymentOperationRecord[];

    return payments;
  } catch (error) {
    logger.error('Failed to get incoming payments', { error: String(error) });
    throw new StellarError(`Failed to get payments: ${error}`);
  }
}

/**
 * Get the transaction details for a payment to extract the memo.
 */
export async function getTransactionMemo(
  transactionHash: string
): Promise<{ memo?: string; memo_type?: string }> {
  const server = getServer();

  try {
    const transaction = await server.transactions().transaction(transactionHash).call();
    return {
      memo: transaction.memo,
      memo_type: transaction.memo_type,
    };
  } catch (error) {
    logger.error('Failed to get transaction memo', {
      hash: transactionHash,
      error: String(error),
    });
    return {};
  }
}

/**
 * Generate a unique memo for a withdrawal transaction.
 * Memo is limited to 28 bytes for text type, so we use a short hash.
 */
export function generateMemo(transactionId: string): string {
  // Use first 12 characters of the UUID (without dashes)
  return transactionId.replace(/-/g, '').substring(0, 12).toUpperCase();
}
