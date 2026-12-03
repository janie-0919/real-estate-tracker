/**
 * 대시보드 집계 (DB 기반)
 *
 * 외부 공공 API를 전혀 호출하지 않고 Supabase `transactions` 테이블만 읽어
 * DashboardData 를 만든다. 데이터는 수집기(ingest.ts)가 채운다.
 *
 * 화면에 보이는 값은 "최근 30일 신고분"이다. 다만 실거래는 계약 후 최대 30일까지 신고가
 * 들어오기 때문에 최근 한 달 치는 아직 덜 쌓여 있다. 그래서 이 구간을 직전 30일과 바로
 * 비교하면 항상 크게 줄어든 것처럼 보인다. 등락률은 신고가 마무리된 두 구간
 * (30~59일 전 vs 60~89일 전)을 비교해 계산한다.
 *
 * 가격 지표는 평균이 아니라 1평(3.3㎡)당 가격의 중위값을 쓴다. 평균은 대형 평형이나 한두 건의
 * 고가 거래, 표본 구성(평형 비중) 변화에 크게 흔들린다.
 */
import { supabaseAdmin } from './supabaseAdmin.js';
import { DISTRICT_CODES } from '../types.js';

const PAGE = 1000; // Supabase(PostgREST) 기본 최대 행 수
const WINDOW_DAYS = 30;
const CONCURRENCY = 8;
const MONTHS = 12;
const SQM_PER_PYEONG = 3.3058;
/** 등락률을 계산하려면 비교하는 두 구간 모두 이만큼의 거래가 있어야 한다 */
const MIN_SAMPLE = 30;
/** 월별 점을 찍으려면 필요한 최소 거래 수 */
const MIN_MONTH_SAMPLE = 30;

export interface MonthlyPoint {
  /** YYYY-MM */
  ym: string;
  count: number;
  /** 1평당 중위가(만원). 표본이 너무 적으면 null */
  medianPpp: number | null;
  /** 신고가 아직 마무리되지 않은 달 (건수가 실제보다 적다) */
  partial: boolean;
}

export interface DistrictSummaryRow {
  district: string;
  count: number;
  avgPrice: number;
  maxPrice: number;
  minPrice: number;
  /** 최근 30일 1평당 중위가(만원) */
  medianPpp: number | null;
  /** 신고 마무리 구간 기준 전월 대비 1평당 중위가 변동률(%). 표본이 부족하면 null */
  changePct: number | null;
  /** 표본이 적어 changePct 를 계산하지 않았다 */
  lowSample: boolean;
  monthly: MonthlyPoint[];
}

export interface DashboardData {
  asOf: {
    /** DB에 있는 가장 최근 계약일 (YYYY-MM-DD) */
    latestDealDate: string | null;
    /** 마지막 수집 시각 (ISO) */
    lastFetchedAt: string | null;
    /** 화면에 보이는 값의 집계 기간 (YYYY-MM-DD) */
    from: string;
    to: string;
    /** 등락률 계산에 쓴 '신고 마무리' 구간 */
    changeFrom: string;
    changeTo: string;
  };
  kpi: {
    /** 최근 30일 거래 건수. changePct 는 changeFrom~changeTo 구간의 건수를 직전 30일과 비교한 값 */
    count: { value: number; changePct: number | null; changeCount: number };
    /** 1평당 중위가 */
    medianPpp: { value: number | null; changePct: number | null };
    maxPrice: { value: number; complexName: string; district: string; neighborhood: string } | null;
    topDistrict: { district: string; count: number; share: number } | null;
  };
  /** 서울 전체 월별 추이 (오래된 달 → 최근 달) */
  monthly: MonthlyPoint[];
  districtSummary: DistrictSummaryRow[];
  empty: boolean;
}

interface SaleRow {
  complex_name: string; district: string; neighborhood: string; price: number; area: number | string; deal_date: string;
}
interface Sale extends SaleRow { ppp: number }

/** 한국 시간 기준 YYYY-MM-DD */
function kstDate(offsetDays = 0): string {
  const d = new Date(Date.now() + 9 * 3600_000 - offsetDays * 86400_000);
  return d.toISOString().slice(0, 10);
}

async function fetchSales(sinceDate: string): Promise<Sale[]> {
  const db = supabaseAdmin!;
  const base = () => db
    .from('transactions')
    .select('complex_name, district, neighborhood, price, area, deal_date', { count: 'exact' })
    .eq('deal_type', 'sale')
    .gte('deal_date', sinceDate)
    .order('deal_date', { ascending: false })
    .order('id');

  // 첫 페이지로 전체 건수를 알아낸 뒤 나머지 페이지를 병렬로 읽는다 (순차 조회는 수 초 걸린다)
  const first = await base().range(0, PAGE - 1);
  if (first.error) throw new Error(`transactions 조회 실패: ${first.error.message}`);
  const total = first.count ?? 0;
  const pageCount = Math.max(0, Math.ceil(total / PAGE) - 1);
  const pages: SaleRow[][] = new Array(pageCount);
  let next = 0;
  // 페이지가 수십 개라 한꺼번에 던지면 오히려 느려진다. 동시 요청 수를 제한한다.
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pageCount) }, async () => {
    while (next < pageCount) {
      const i = next++;
      const from = (i + 1) * PAGE;
      const r = await base().range(from, from + PAGE - 1);
      if (r.error) throw new Error(`transactions 조회 실패: ${r.error.message}`);
      pages[i] = (r.data ?? []) as SaleRow[];
    }
  }));
  return [...((first.data ?? []) as SaleRow[]), ...pages.flat()].map(r => {
    const area = Number(r.area);
    return { ...r, ppp: area > 0 ? r.price / (area / SQM_PER_PYEONG) : NaN };
  }).filter(r => Number.isFinite(r.ppp));
}

async function fetchLastFetchedAt(): Promise<string | null> {
  const { data } = await supabaseAdmin!
    .from('ingest_progress')
    .select('fetched_at')
    .order('fetched_at', { ascending: false })
    .limit(1);
  return data?.[0]?.fetched_at ?? null;
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
}
const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : 0);
const changePct = (cur: number | null, prev: number | null) =>
  cur !== null && prev !== null && prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null;

/** 최근 MONTHS 개월의 'YYYY-MM' (오래된 달 → 최근 달) */
function monthKeys(): string[] {
  const [y, m] = kstDate().split('-').map(Number);
  return Array.from({ length: MONTHS }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (MONTHS - 1 - i), 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}

function buildMonthly(sales: Sale[], keys: string[]): MonthlyPoint[] {
  const by = new Map<string, number[]>(keys.map(k => [k, []]));
  for (const s of sales) by.get(s.deal_date.slice(0, 7))?.push(s.ppp);
  // 신고 기한(30일)이 아직 안 지난 계약이 섞여 있는 달은 건수가 실제보다 적다
  const cutoff = kstDate(WINDOW_DAYS);
  return keys.map(ym => {
    const list = by.get(ym) ?? [];
    const [y, m] = ym.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    return {
      ym,
      count: list.length,
      medianPpp: list.length >= MIN_MONTH_SAMPLE ? median(list) : null,
      partial: lastDay > cutoff,
    };
  });
}

export async function computeDashboardFromDb(): Promise<DashboardData> {
  if (!supabaseAdmin) throw new Error('Supabase 미설정');

  const keys = monthKeys();
  const today = kstDate();
  const curFrom = kstDate(WINDOW_DAYS - 1);              // 최근 30일 (오늘 포함)
  const mTo = kstDate(WINDOW_DAYS);                      // 신고 마무리 구간: 30~59일 전
  const mFrom = kstDate(WINDOW_DAYS * 2 - 1);
  const pTo = kstDate(WINDOW_DAYS * 2);                  // 그 직전: 60~89일 전
  const pFrom = kstDate(WINDOW_DAYS * 3 - 1);
  const [rows, lastFetchedAt] = await Promise.all([fetchSales(`${keys[0]}-01`), fetchLastFetchedAt()]);

  const inRange = (r: Sale, from: string, to: string) => r.deal_date >= from && r.deal_date <= to;
  const cur = rows.filter(r => inRange(r, curFrom, today));
  const mature = rows.filter(r => inRange(r, mFrom, mTo));
  const matureBefore = rows.filter(r => inRange(r, pFrom, pTo));

  // ── KPI ──
  let maxRow: Sale | null = null;
  const countByDistrict = new Map<string, number>();
  for (const r of cur) {
    if (!maxRow || r.price > maxRow.price) maxRow = r;
    countByDistrict.set(r.district, (countByDistrict.get(r.district) ?? 0) + 1);
  }
  const topEntry = [...countByDistrict.entries()].sort((a, b) => b[1] - a[1])[0];
  const enough = (a: Sale[], b: Sale[]) => a.length >= MIN_SAMPLE && b.length >= MIN_SAMPLE;
  const seoulChange = enough(mature, matureBefore)
    ? changePct(median(mature.map(r => r.ppp)), median(matureBefore.map(r => r.ppp))) : null;

  // ── 구별 ──
  const group = (list: Sale[]) => {
    const m = new Map<string, Sale[]>();
    for (const r of list) {
      const l = m.get(r.district) ?? [];
      l.push(r);
      m.set(r.district, l);
    }
    return m;
  };
  const allBy = group(rows);
  const curBy = group(cur);
  const matureBy = group(mature);
  const matureBeforeBy = group(matureBefore);
  const districtSummary: DistrictSummaryRow[] = Object.keys(DISTRICT_CODES)
    .filter(n => n.startsWith('서울 '))
    .map(name => {
      const c = curBy.get(name) ?? [];
      const m = matureBy.get(name) ?? [];
      const b = matureBeforeBy.get(name) ?? [];
      const prices = c.map(r => r.price);
      const ok = enough(m, b);
      return {
        district: name,
        count: c.length,
        avgPrice: avg(prices),
        maxPrice: prices.length ? Math.max(...prices) : 0,
        minPrice: prices.length ? Math.min(...prices) : 0,
        medianPpp: median(c.map(r => r.ppp)),
        changePct: ok ? changePct(median(m.map(r => r.ppp)), median(b.map(r => r.ppp))) : null,
        lowSample: !ok,
        monthly: buildMonthly(allBy.get(name) ?? [], keys),
      };
    })
    .sort((a, b) => b.avgPrice - a.avgPrice);

  return {
    asOf: {
      latestDealDate: rows[0]?.deal_date ?? null,
      lastFetchedAt,
      from: curFrom, to: today,
      changeFrom: mFrom, changeTo: mTo,
    },
    kpi: {
      count: {
        value: cur.length,
        changeCount: mature.length,
        changePct: matureBefore.length > 0 ? changePct(mature.length, matureBefore.length) : null,
      },
      medianPpp: { value: median(cur.map(r => r.ppp)), changePct: seoulChange },
      maxPrice: maxRow
        ? { value: maxRow.price, complexName: maxRow.complex_name, district: maxRow.district, neighborhood: maxRow.neighborhood }
        : null,
      topDistrict: topEntry ? { district: topEntry[0], count: topEntry[1], share: topEntry[1] / cur.length } : null,
    },
    monthly: buildMonthly(rows, keys),
    districtSummary,
    empty: cur.length === 0,
  };
}
