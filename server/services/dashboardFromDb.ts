/**
 * 대시보드 집계 (DB 기반)
 *
 * 외부 공공 API를 전혀 호출하지 않고 Supabase `transactions` 테이블만 읽어
 * DashboardData 를 만든다. 데이터는 수집기(ingest.ts)가 채운다.
 */
import { supabaseAdmin } from './supabaseAdmin.js';
import { aggregateByComplex, getRecentMonths } from './rebTransactions.js';
import { DISTRICT_CODES, type Transaction } from '../types.js';
import type { DashboardData } from './dashboardAggregator.js';

const PAGE = 1000; // Supabase(PostgREST) 기본 최대 행 수
const FEATURED = ['서울 강남구', '서울 마포구', '서울 용산구'];

interface DbRow {
  id: string; deal_type: Transaction['dealType']; complex_name: string; district: string;
  district_code: string; neighborhood: string; price: number; monthly_rent: number | null;
  area: number; floor: number | null; build_year: number | null; deal_date: string;
}

const toTx = (r: DbRow): Transaction => ({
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

async function fetchAll(dealTypes: string[], sinceDate: string): Promise<DbRow[]> {
  const db = supabaseAdmin!;
  const out: DbRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('transactions')
      .select('*')
      .in('deal_type', dealTypes)
      .gte('deal_date', sinceDate)
      .order('deal_date', { ascending: false })
      .order('id')
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`transactions 조회 실패: ${error.message}`);
    out.push(...((data ?? []) as DbRow[]));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

function summarize(txs: Transaction[], district: string) {
  if (txs.length === 0) return { district, count: 0, avgPrice: 0, maxPrice: 0, minPrice: 0 };
  let sum = 0, max = 0, min = Infinity;
  for (const t of txs) { sum += t.price; max = Math.max(max, t.price); min = Math.min(min, t.price); }
  return { district, count: txs.length, avgPrice: Math.round(sum / txs.length), maxPrice: max, minPrice: min };
}

export async function computeDashboardFromDb(): Promise<DashboardData> {
  if (!supabaseAdmin) throw new Error('Supabase 미설정');

  const [cur, prev] = getRecentMonths(2);
  const since = `${prev.slice(0, 4)}-${prev.slice(4)}-01`;
  const rows = await fetchAll(['sale', 'lease', 'monthly'], since);
  const all = rows.map(toTx);
  const sales = all.filter(t => t.dealType === 'sale');

  // 구별로 묶되, 이번 달 매매가 있으면 이번 달, 없으면 지난달 (기존 집계와 동일한 규칙)
  const curPrefix = `${cur.slice(0, 4)}-${cur.slice(4)}`;
  const seoul = Object.entries(DISTRICT_CODES).filter(([n]) => n.startsWith('서울 '));
  const salesByCode = new Map<string, Transaction[]>();
  for (const t of sales) {
    const list = salesByCode.get(t.districtCode) ?? [];
    list.push(t);
    salesByCode.set(t.districtCode, list);
  }
  const pickedSales = new Map<string, Transaction[]>();
  for (const [, code] of seoul) {
    const list = salesByCode.get(code) ?? [];
    const thisMonth = list.filter(t => t.dealDate.startsWith(curPrefix));
    pickedSales.set(code, thisMonth.length > 0 ? thisMonth : list);
  }

  const districtSummary = seoul.map(([name, code]) => summarize(pickedSales.get(code) ?? [], name));

  const complexes: DashboardData['topComplexes'] = [];
  for (const [name, code] of seoul) {
    const txs = pickedSales.get(code) ?? [];
    for (const s of aggregateByComplex(txs).values()) {
      complexes.push({
        complexName: s.complexName, neighborhood: s.neighborhood, district: name,
        avgPrice: s.avgPrice, minPrice: s.minPrice, maxPrice: s.maxPrice,
        transactionCount: s.transactions.length, recentTransactions: s.transactions.slice(0, 3),
      });
    }
  }
  const topComplexes = complexes.sort((a, b) => b.maxPrice - a.maxPrice).slice(0, 4);

  const prices = sales.map(t => t.price);
  const countByDistrict = new Map<string, number>();
  for (const t of sales) countByDistrict.set(t.district, (countByDistrict.get(t.district) ?? 0) + 1);
  const top = [...countByDistrict.entries()].sort((a, b) => b[1] - a[1])[0];
  const nationalStats: DashboardData['nationalStats'] = {
    totalCount: sales.length,
    avgPrice: prices.length ? Math.round(prices.reduce((s, p) => s + p, 0) / prices.length) : 0,
    maxPrice: prices.length ? Math.max(...prices) : 0,
    topDistrict: top ? { district: top[0], count: top[1] } : null,
  };

  // rows 는 deal_date 내림차순이라 앞에서부터 4건씩 자르면 최신순
  const recentTx: DashboardData['recentTx'] = {};
  for (const name of FEATURED) {
    const inDistrict = all.filter(t => t.district === name);
    recentTx[name] = (['sale', 'lease', 'monthly'] as const)
      .flatMap(kind => inDistrict.filter(t => t.dealType === kind).slice(0, 4));
  }

  return { districtSummary, topComplexes, nationalStats, recentTx };
}
