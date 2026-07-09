// Script to create a test partner
// Run: npx tsx scripts/create-test-partner.ts

import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

async function main() {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    console.error('Missing SUPABASE env variables. Run with:');
    console.error('  npx tsx --env-file=.env.local scripts/create-test-partner.ts');
    process.exit(1);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Generate API key
  const apiKey = `sanca_${crypto.randomBytes(32).toString('hex')}`;
  const apiKeyHash = crypto.createHash('sha256').update(apiKey).digest('hex');

  // Insert partner
  const { data, error } = await supabase
    .from('partners')
    .insert({
      name: 'test-partner',
      api_key_hash: apiKeyHash,
      webhook_url: null,
      is_active: true,
    })
    .select()
    .single();

  if (error) {
    console.error('Error creating partner:', error.message);
    process.exit(1);
  }

  console.log('============================================');
  console.log('  TEST PARTNER CREATED SUCCESSFULLY');
  console.log('============================================');
  console.log('');
  console.log('Partner ID:', data.id);
  console.log('Partner Name:', data.name);
  console.log('');
  console.log('API Key (save this — it cannot be retrieved later):');
  console.log(`  ${apiKey}`);
  console.log('');
  console.log('Add to your .env.local or use in X-API-Key header:');
  console.log(`  X-API-Key: ${apiKey}`);
  console.log('');
}

main();
