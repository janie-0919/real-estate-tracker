/**
 * 실거래 조회 (DB 기반)
 *
 * 외부 공공 API를 호출하지 않고 Supabase `transactions` 테이블만 읽는다.
 * 데이터는 수집기(ingest.ts)가 채운다.
 */
import { supabaseAdmin } from './supabaseAdmin.js';
import { getRecentMonths } from './rebTransactions.js';
import type { Transaction } from '../types.js';

const PAGE = 1000;           // PostgREST 기본 최대 행 수
const MAX_ROWS = 5000;       // 한 요청에서 읽을 상한

export interface DbRow {
  id: string; deal_type: Transaction['dealType']; complex_name: string; district: string;
  district_code: string; neighborhood: string; price: number; monthly_rent: number | null;
  area: number; floor: number | null; build_year: number | null; deal_date: string;
}

export const rowToTx = (r: DbRow): Transaction => ({
  id: r.id,
  complexName: r.complex_name,
  district: r.district,
  neighborhood: r.neighborhood,
  districtCode: r.district_code,
  dealType: r.deal_type,
  price: r.price,
  monthlyRent: r.monthly_rent ?? undefined,
  area: Number(r.area),
  floor: r.floor ?? 0,
  buildYear: r.build_year ?? 0,
  dealDate: r.deal_date,
  isCancelled: false,
});

/** 'YYYYMM' → 그 달 1일, 다음 달 1일 (반열린 구간) */
export function monthRange(yearMonth: string): { from: string; to: string } {
  const y = Number(yearMonth.slice(0, 4));
  const m = Number(yearMonth.slice(4, 6));
  const next = m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 };
  const f = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, '0')}-01`;
  return { from: f(y, m), to: f(next.y, next.m) };
}

/** 최근 N개월(현재 월 포함)의 시작일 */
export function sinceMonths(n: number): string {
  const months = getRecentMonths(n);
  return monthRange(months[months.length - 1]).from;
}

export interface TxQuery {
  districtCode: string;
  from: string;                  // YYYY-MM-DD (포함)
  to?: string;                   // YYYY-MM-DD (미포함)
  dealTypes: Array<Transaction['dealType']>;
  complex?: string;
}

export async function queryTransactions(q: TxQuery): Promise<DbRow[]> {
  if (!supabaseAdmin) throw new Error('Supabase 미설정');
  const out: DbRow[] = [];
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
    let query = supabaseAdmin
      .from('transactions')
      .select('*')
      .eq('district_code', q.districtCode)
      .in('deal_type', q.dealTypes)
      .gte('deal_date', q.from)
      .order('deal_date', { ascending: false })
      .order('id')
      .range(offset, offset + PAGE - 1);
    if (q.to) query = query.lt('deal_date', q.to);
    if (q.complex) query = query.ilike('complex_name', `%${q.complex.replace(/[\\%_]/g, m => `\\${m}`)}%`);

    const { data, error } = await query;
    if (error) throw new Error(`transactions 조회 실패: ${error.message}`);
    out.push(...((data ?? []) as DbRow[]));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

/** 기존 API의 dealType 파라미터를 DB deal_type 목록으로 변환 (lease 는 월세 포함) */
export function dealTypesFor(dealType: string): Array<Transaction['dealType']> {
  if (dealType === 'sale') return ['sale'];
  if (dealType === 'monthly') return ['monthly'];
  if (dealType === 'lease') return ['lease', 'monthly'];
  return ['sale', 'lease', 'monthly'];
}
