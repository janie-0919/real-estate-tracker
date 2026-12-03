/**
 * 실거래 수집기: 공공 API → Supabase `transactions` 테이블
 *
 * 사용자 요청 경로에서는 절대 호출하지 않는다. CLI(`npm run ingest`)나
 * 외부 스케줄러가 부르는 /api/cron/ingest 에서만 사용한다.
 *
 * - 구×월×유형 단위로 `ingest_progress`에 기록해, 쿼터가 허용하는 만큼만 받고 이어받는다.
 * - 호출은 순차(간격 delayMs)로 보내고, 429/실패가 연속되면 즉시 중단한다 (쿼터 낭비 방지).
 * - 최근 2개월은 계속 바뀌므로 REFRESH_MS 이후 다시 받는다. 그보다 오래된 달은 한 번만 받는다.
 */
import { supabaseAdmin } from './supabaseAdmin.js';
import {
  fetchSaleTransactions,
  fetchLeaseTransactions,
  getRecentMonths,
  UpstreamError,
} from './rebTransactions.js';
import { DISTRICT_CODES, type Transaction } from '../types.js';

const REFRESH_MS = 1000 * 60 * 60 * 6;
const UPSERT_CHUNK = 500;
const MAX_CONSECUTIVE_FAILURES = 3;

type DealKind = 'sale' | 'lease';
interface Job { code: string; ym: string; kind: DealKind; recent: boolean }

export interface IngestOptions {
  /** 이번 실행에서 보낼 외부 API 호출 상한 */
  maxCalls: number;
  /** 수집할 과거 개월 수 (현재 월 포함) */
  months?: number;
  /** 호출 사이 대기(ms). data.go.kr 초당 제한 회피용 */
  delayMs?: number;
  /** 서울만 수집 */
  seoulOnly?: boolean;
  /** 이번 실행의 시간 상한(ms). 서버리스 함수 제한 초과를 막는다 */
  maxMs?: number;
}

export interface IngestReport {
  attempted: number;
  succeeded: number;
  rows: number;
  pendingLeft: number;
  stoppedReason: 'done' | 'budget' | 'upstream-failure' | 'no-db';
  lastError?: string;
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function toRow(t: Transaction) {
  return {
    id: t.id,
    deal_type: t.dealType,
    complex_name: t.complexName,
    district: t.district,
    district_code: t.districtCode,
    neighborhood: t.neighborhood,
    price: t.price,
    monthly_rent: t.monthlyRent ?? null,
    area: t.area,
    floor: Number.isFinite(t.floor) ? t.floor : null,
    build_year: Number.isFinite(t.buildYear) ? t.buildYear : null,
    deal_date: t.dealDate,
  };
}

async function buildJobs(months: number, seoulOnly: boolean): Promise<Job[]> {
  const db = supabaseAdmin!;
  const recentSet = new Set(getRecentMonths(2));
  const monthList = getRecentMonths(months);

  const { data: progress, error } = await db
    .from('ingest_progress')
    .select('district_code, year_month, deal_type, fetched_at');
  if (error) throw new Error(`ingest_progress 조회 실패: ${error.message}`);

  const done = new Map<string, number>();
  for (const p of progress ?? []) {
    done.set(`${p.district_code}:${p.year_month}:${p.deal_type}`, new Date(p.fetched_at).getTime());
  }

  const entries = Object.entries(DISTRICT_CODES)
    .filter(([name]) => !seoulOnly || name.startsWith('서울 '))
    // 서울 우선
    .sort(([a], [b]) => Number(b.startsWith('서울 ')) - Number(a.startsWith('서울 ')));

  const now = Date.now();
  const jobs: Job[] = [];
  // 최근 월 먼저 (사용자에게 가장 가치 있는 데이터), 그다음 과거 월
  for (const ym of monthList) {
    for (const [, code] of entries) {
      for (const kind of ['sale', 'lease'] as const) {
        const recent = recentSet.has(ym);
        const at = done.get(`${code}:${ym}:${kind}`);
        if (at === undefined || (recent && now - at > REFRESH_MS)) jobs.push({ code, ym, kind, recent });
      }
    }
  }
  return jobs;
}

async function runJob(job: Job): Promise<number> {
  const db = supabaseAdmin!;
  const txs = job.kind === 'sale'
    ? await fetchSaleTransactions(job.code, job.ym, { strict: true })
    : await fetchLeaseTransactions(job.code, job.ym, { strict: true });

  // 같은 id가 한 배치에 두 번 있으면 upsert가 실패하므로 제거
  const byId = new Map<string, ReturnType<typeof toRow>>();
  for (const t of txs) byId.set(t.id, toRow(t));
  const rows = [...byId.values()];

  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const { error } = await db.from('transactions').upsert(rows.slice(i, i + UPSERT_CHUNK), { onConflict: 'id' });
    if (error) throw new Error(`transactions 저장 실패: ${error.message}`);
  }

  const { error } = await db.from('ingest_progress').upsert({
    district_code: job.code,
    year_month: job.ym,
    deal_type: job.kind,
    row_count: rows.length,
    fetched_at: new Date().toISOString(),
  });
  if (error) throw new Error(`ingest_progress 저장 실패: ${error.message}`);
  return rows.length;
}

export async function runIngest(opts: IngestOptions): Promise<IngestReport> {
  if (!supabaseAdmin) {
    return { attempted: 0, succeeded: 0, rows: 0, pendingLeft: 0, stoppedReason: 'no-db' };
  }
  const delayMs = opts.delayMs ?? 700;
  const jobs = await buildJobs(opts.months ?? 12, opts.seoulOnly ?? false);

  const report: IngestReport = {
    attempted: 0, succeeded: 0, rows: 0, pendingLeft: jobs.length, stoppedReason: 'done',
  };
  let consecutiveFailures = 0;
  // 429 가 난 유형(sale/lease)은 이번 실행에서 건너뛰고, 다른 유형은 계속 수집한다
  const blocked = new Set<DealKind>();

  const deadline = opts.maxMs ? Date.now() + opts.maxMs : Infinity;

  for (const job of jobs) {
    if (Date.now() > deadline) { report.stoppedReason = 'budget'; break; }
    if (blocked.has(job.kind)) continue;
    if (blocked.size === 2) break;
    if (report.attempted >= opts.maxCalls) { report.stoppedReason = 'budget'; break; }
    report.attempted++;
    try {
      report.rows += await runJob(job);
      report.succeeded++;
      report.pendingLeft--;
      consecutiveFailures = 0;
    } catch (err) {
      consecutiveFailures++;
      report.lastError = err instanceof Error ? err.message : String(err);
      console.warn(`[ingest] ${job.code} ${job.ym} ${job.kind} 실패: ${report.lastError}`);
      // 429 는 쿼터/속도 제한이므로 더 두드려도 의미가 없다
      const isRateLimit = err instanceof UpstreamError && err.status === 429;
      if (isRateLimit) {
        blocked.add(job.kind);
        report.stoppedReason = 'upstream-failure';
        consecutiveFailures = 0;
      } else if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        report.stoppedReason = 'upstream-failure';
        break;
      }
    }
    await sleep(delayMs);
  }
  return report;
}
