/**
 * 실거래 수집 CLI
 *   npm run ingest -- --max=200 --months=12 --seoul
 */
import 'dotenv/config';
import { runIngest } from '../services/ingest.js';

const arg = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.split('=')[1];
const report = await runIngest({
  maxCalls: Number(arg('max') ?? 100),
  months: Number(arg('months') ?? 12),
  delayMs: Number(arg('delay') ?? 700),
  seoulOnly: process.argv.includes('--seoul'),
});
console.log(JSON.stringify(report, null, 2));
process.exit(report.stoppedReason === 'no-db' ? 1 : 0);
