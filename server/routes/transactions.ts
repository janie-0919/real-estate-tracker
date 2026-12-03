import { Router, type Request, type Response } from 'express';
import { fetchSaleTransactions, aggregateByComplex, getRecentMonths } from '../services/rebTransactions.js';
import { DISTRICT_CODES, type Transaction } from '../types.js';
import { cache, TTL, txCacheKey } from '../services/cache.js';
import { queryTransactions, rowToTx, monthRange, sinceMonths, dealTypesFor, type DbRow } from '../services/transactionsDb.js';
import { supabaseAdmin } from '../services/supabaseAdmin.js';

const router = Router();

/**
 * GET /api/transactions
 * 실거래가 조회 — DB(transactions 테이블) 기반, 외부 API 호출 없음
 *
 * Query params:
 *   district / districtCode - 지역명 또는 시군구코드 (필수)
 *   yearMonth  - 조회 연월 (예: "202401"), 없으면 최근 6개월
 *   dealType   - "sale" | "lease" | "monthly" | "all" (기본: "all")
 *   complex    - 단지명 부분 일치 (선택)
 *   area       - 면적 필터 (선택, ±10㎡ 범위)
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    const { district, districtCode, yearMonth, dealType = 'all', complex, area } = req.query as Record<string, string>;

    const code = districtCode ?? DISTRICT_CODES[district];
    if (!code) {
      return res.status(400).json({ success: false, error: `알 수 없는 지역입니다: ${district}` });
    }

    const months = yearMonth ? [yearMonth] : getRecentMonths(6);
    const range = yearMonth ? monthRange(yearMonth) : { from: sinceMonths(6), to: undefined };

    const rows = await queryTransactions({
      districtCode: code,
      from: range.from,
      to: range.to,
      dealTypes: dealTypesFor(dealType),
      complex: complex || undefined,
    });
    let transactions: Transaction[] = rows.map(rowToTx);

    if (area) {
      const areaNum = parseFloat(area);
      transactions = transactions.filter(t => Math.abs(t.area - areaNum) <= 10);
    }

    return res.json({
      success: true,
      data: transactions, // 쿼리에서 이미 deal_date 내림차순
      meta: { totalCount: transactions.length, districtCode: code, months },
    });
  } catch (err) {
    console.error('[/api/transactions]', err);
    return res.status(500).json({ success: false, error: '실거래가 조회에 실패했습니다.' });
  }
});

/**
 * GET /api/transactions/prev?ids=["id1","id2"]
 * 거래 id 목록에 대해 같은 단지·같은 면적(±1㎡)·같은 유형의 직전 거래를 돌려준다.
 * 목록 응답을 느리게 만드는 거래당 조회를 분리해, 화면이 목록을 먼저 그린 뒤 채우게 한다.
 */
router.get('/prev', async (req: Request, res: Response) => {
  try {
    if (!supabaseAdmin) throw new Error('Supabase 미설정');
    let ids: unknown;
    try { ids = JSON.parse(String(req.query.ids ?? '[]')); } catch { ids = null; }
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 50 || !ids.every(i => typeof i === 'string')) {
      return res.status(400).json({ success: false, error: 'ids 가 올바르지 않습니다.' });
    }

    const { data, error } = await supabaseAdmin.from('transactions').select('*').in('id', ids as string[]);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as DbRow[];

    const entries = await Promise.all(rows.map(async r => {
      const area = Number(r.area);
      const { data: prev } = await supabaseAdmin!
        .from('transactions')
        .select('price, deal_date')
        .eq('district_code', r.district_code)
        .eq('complex_name', r.complex_name)
        .eq('deal_type', r.deal_type)
        .gte('area', area - 1)
        .lte('area', area + 1)
        .lt('deal_date', r.deal_date)
        .order('deal_date', { ascending: false })
        .limit(1);
      const p = prev?.[0] as { price: number; deal_date: string } | undefined;
      return [r.id, { prevPrice: p?.price ?? null, prevDate: p?.deal_date ?? null }] as const;
    }));

    res.set('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
    return res.json({ success: true, data: Object.fromEntries(entries) });
  } catch (err) {
    console.error('[/api/transactions/prev]', err);
    return res.status(500).json({ success: false, error: '직전 거래 조회에 실패했습니다.' });
  }
});

/**
 * GET /api/transactions/list
 * 실거래 목록 — 필터·정렬·페이지를 DB에서 처리한다 (필요한 한 페이지만 읽는다).
 *
 * Query params:
 *   district  - 쉼표로 구분한 지역명 (예: "서울 강남구,서울 마포구"). 없으면 서울 전체
 *   deal      - sale | lease | monthly (없으면 전체)
 *   q         - 단지명/법정동 부분 일치
 *   pmin pmax - 가격(만원)   amin amax - 면적(㎡)   fmin fmax - 층
 *   sort      - dealDate(기본) | price | area | floor     dir - asc | desc(기본)
 *   page      - 1부터 (기본 1)    size - 최대 50 (기본 20)
 */
const LIST_SORT: Record<string, string> = {
  dealDate: 'deal_date', price: 'price', area: 'area', floor: 'floor',
};
const SEOUL_CODES = Object.entries(DISTRICT_CODES).filter(([n]) => n.startsWith('서울 ')).map(([, c]) => c);

router.get('/list', async (req: Request, res: Response) => {
  try {
    if (!supabaseAdmin) throw new Error('Supabase 미설정');
    const qs = req.query as Record<string, string | undefined>;

    const codes = (qs.district ?? '')
      .split(',').map(n => DISTRICT_CODES[n.trim()]).filter((c): c is string => !!c);
    const size = Math.min(Math.max(parseInt(qs.size ?? '20', 10) || 20, 1), 50);
    const page = Math.max(parseInt(qs.page ?? '1', 10) || 1, 1);
    const sortCol = LIST_SORT[qs.sort ?? ''] ?? 'deal_date';
    const asc = qs.dir === 'asc';
    const num = (k: string) => {
      const v = qs[k];
      if (v === undefined || v === '') return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };

    const deal = qs.deal && ['sale', 'lease', 'monthly'].includes(qs.deal) ? qs.deal : undefined;
    // PostgREST 필터 구문을 깨는 문자( , ( ) % _ \ )는 제거한다
    const q = (qs.q ?? '').replace(/[,()%_\*]/g, ' ').trim().slice(0, 40);
    const [pmin, pmax, amin, amax, fmin, fmax] = ['pmin', 'pmax', 'amin', 'amax', 'fmin', 'fmax'].map(num);
    const districtCodes = codes.length ? codes : SEOUL_CODES;

    // 행 조회와 건수 조회에 같은 조건을 적용한다
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const applyFilters = <T extends { in: any; eq: any; or: any; gte: any; lte: any }>(query: T): T => {
      let qb = query.in('district_code', districtCodes);
      if (deal) qb = qb.eq('deal_type', deal);
      if (q) qb = qb.or(`complex_name.ilike.%${q}%,neighborhood.ilike.%${q}%`);
      if (pmin !== undefined) qb = qb.gte('price', pmin);
      if (pmax !== undefined) qb = qb.lte('price', pmax);
      if (amin !== undefined) qb = qb.gte('area', amin);
      if (amax !== undefined) qb = qb.lte('area', amax);
      if (fmin !== undefined) qb = qb.gte('floor', fmin);
      if (fmax !== undefined) qb = qb.lte('floor', fmax);
      return qb;
    };

    const from = (page - 1) * size;
    const rowsQuery = applyFilters(supabaseAdmin.from('transactions').select('*'))
      .order(sortCol, { ascending: asc, nullsFirst: false })
      .order('deal_date', { ascending: false })
      .order('id')
      .range(from, from + size - 1);

    // 건수는 정렬·페이지와 무관하므로 조건만 같으면 재사용한다 (페이지를 넘기거나 정렬을 바꿀 때 다시 세지 않는다).
    // 22만 건 count 는 행 조회보다 느리기 때문에, 캐시가 없으면 행 조회와 동시에 보낸다.
    const countKey = `txcount:${[districtCodes.join('.'), deal, q, pmin, pmax, amin, amax, fmin, fmax].join('|')}`;
    const cachedCount = cache.get<number>(countKey); // 없으면 null
    const countPromise = cachedCount !== null
      ? Promise.resolve({ count: cachedCount, error: null })
      : applyFilters(supabaseAdmin.from('transactions').select('id', { count: 'exact', head: true }));

    const [rowsRes, countRes] = await Promise.all([rowsQuery, countPromise]);
    if (rowsRes.error) throw new Error(rowsRes.error.message);
    if (countRes.error) throw new Error(countRes.error.message);
    const total = countRes.count ?? 0;
    if (cachedCount === null) cache.set(countKey, total, 1000 * 60 * 5);
    const rows = (rowsRes.data ?? []) as DbRow[];

    // 직전 거래가는 별도 엔드포인트(/prev)로 나눠서 받는다. 목록을 먼저 보여주기 위해서다.
    const items = rows.map(rowToTx);

    // 데이터는 수집(1시간 주기) 때만 바뀐다. CDN 에 5분 두고, 그 뒤에도 1시간은 묵은 응답을 먼저 주며 갱신한다.
    res.set('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
    return res.json({ success: true, data: { items, total, page, size } });
  } catch (err) {
    console.error('[/api/transactions/list]', err);
    return res.status(500).json({ success: false, error: '실거래 목록 조회에 실패했습니다.' });
  }
});

/**
 * GET /api/transactions/recent
 * 구 단위 최근 실거래 + 같은 단지·같은 면적의 직전 거래가 (대시보드 '최근 실거래' 표용)
 *
 * Query params:
 *   district - 지역명 (필수)
 *   dealType - sale | lease | monthly (기본 sale)
 *   limit    - 최대 20 (기본 8)
 */
router.get('/recent', async (req: Request, res: Response) => {
  try {
    const { district, dealType = 'sale' } = req.query as Record<string, string>;
    const limit = Math.min(Math.max(parseInt((req.query.limit as string) ?? '8', 10) || 8, 1), 20);
    const code = DISTRICT_CODES[district];
    if (!code) return res.status(400).json({ success: false, error: `알 수 없는 지역입니다: ${district}` });
    if (!['sale', 'lease', 'monthly'].includes(dealType)) {
      return res.status(400).json({ success: false, error: 'dealType 이 올바르지 않습니다.' });
    }
    if (!supabaseAdmin) throw new Error('Supabase 미설정');

    const { data, error } = await supabaseAdmin
      .from('transactions')
      .select('*')
      .eq('district_code', code)
      .eq('deal_type', dealType)
      .order('deal_date', { ascending: false })
      .order('id')
      .limit(limit);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as DbRow[];

    // 같은 단지·같은 면적(±1㎡)의 직전 거래
    const items = await Promise.all(rows.map(async r => {
      const area = Number(r.area);
      const { data: prev } = await supabaseAdmin!
        .from('transactions')
        .select('price, deal_date')
        .eq('district_code', code)
        .eq('complex_name', r.complex_name)
        .eq('deal_type', dealType)
        .gte('area', area - 1)
        .lte('area', area + 1)
        .lt('deal_date', r.deal_date)
        .order('deal_date', { ascending: false })
        .limit(1);
      const p = prev?.[0] as { price: number; deal_date: string } | undefined;
      return { ...rowToTx(r), prevPrice: p?.price ?? null, prevDate: p?.deal_date ?? null };
    }));

    res.set('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=600');
    return res.json({ success: true, data: items });
  } catch (err) {
    console.error('[/api/transactions/recent]', err);
    return res.status(500).json({ success: false, error: '최근 실거래 조회에 실패했습니다.' });
  }
});

/**
 * GET /api/transactions/complex-stats
 * 단지별 매매 통계 — DB 기반
 */
router.get('/complex-stats', async (req: Request, res: Response) => {
  try {
    const { district, districtCode, months = '3', minCount = '1' } = req.query as Record<string, string>;
    const code = districtCode ?? DISTRICT_CODES[district];
    if (!code) {
      return res.status(400).json({ success: false, error: '지역 코드가 없습니다.' });
    }

    const rows = await queryTransactions({
      districtCode: code,
      from: sinceMonths(parseInt(months, 10)),
      dealTypes: ['sale'],
    });
    const stats = aggregateByComplex(rows.map(rowToTx));

    const minCountNum = parseInt(minCount, 10);
    const result = Array.from(stats.values())
      .filter(s => s.transactions.length >= minCountNum)
      .sort((a, b) => b.transactions.length - a.transactions.length)
      .map(s => ({
        complexName: s.complexName,
        neighborhood: s.neighborhood,
        avgPrice: s.avgPrice,
        minPrice: s.minPrice,
        maxPrice: s.maxPrice,
        transactionCount: s.transactions.length,
        recentTransactions: s.transactions.slice(0, 5),
      }));

    return res.json({ success: true, data: result });
  } catch (err) {
    console.error('[/api/transactions/complex-stats]', err);
    return res.status(500).json({ success: false, error: '통계 조회 실패' });
  }
});

/**
 * GET /api/transactions/latest?items=[{"district":"서울 서대문구","name":"DMC에코자이"}, ...]
 * 즐겨찾기처럼 여러 단지의 "최근 매매 1건 / 최근 전월세 1건"만 한 번에 조회한다.
 * 단지마다 6개월치 거래 전체를 내려받던 것을 요청 1회·소량 응답으로 줄인다.
 */
router.get('/latest', async (req: Request, res: Response) => {
  try {
    if (!supabaseAdmin) return res.status(503).json({ success: false, error: 'DB가 설정되지 않았습니다.' });

    let items: Array<{ district: string; name: string }>;
    try {
      items = JSON.parse(String(req.query.items ?? '[]'));
    } catch {
      return res.status(400).json({ success: false, error: 'items 형식이 올바르지 않습니다.' });
    }
    if (!Array.isArray(items)) return res.status(400).json({ success: false, error: 'items 는 배열이어야 합니다.' });
    items = items
      .filter(i => i && typeof i.district === 'string' && typeof i.name === 'string')
      .slice(0, 30);

    const db = supabaseAdmin;
    const latestOf = async (district: string, name: string, types: string[]) => {
      const { data, error } = await db
        .from('transactions')
        .select('*')
        .eq('district', district)
        .eq('complex_name', name)
        .in('deal_type', types)
        .order('deal_date', { ascending: false })
        .limit(1);
      if (error) throw new Error(error.message);
      return data && data.length ? rowToTx(data[0] as DbRow) : null;
    };

    const entries = await Promise.all(
      items.map(async ({ district, name }) => {
        const [sale, lease] = await Promise.all([
          latestOf(district, name, ['sale']),
          latestOf(district, name, ['lease', 'monthly']),
        ]);
        return [`${district}|${name}`, { sale, lease }] as const;
      }),
    );

    res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    return res.json({ success: true, data: Object.fromEntries(entries) });
  } catch (err) {
    console.error('[/api/transactions/latest]', err);
    return res.status(500).json({ success: false, error: '최근 거래 조회 실패' });
  }
});

/**
 * GET /api/transactions/top-complexes
 * 최고가 단지 TOP N
 *
 * ✅ 최적화:
 *   - 월별 공유 캐시 활용으로 district-summary / national-stats 와 API 호출 공유
 *   - sido='서울' 시 서울 25개 구만 조회 (불필요한 전국 조회 방지)
 */
router.get('/top-complexes', async (req: Request, res: Response) => {
  try {
    const { months = '1', limit = '4', sido } = req.query as Record<string, string>;
    const monthList = getRecentMonths(parseInt(months, 10));
    const limitNum = parseInt(limit, 10);

    const cacheKey = `top-complexes:${sido ?? 'all'}:${monthList.join('-')}:${limitNum}`;
    const cached = cache.get<unknown[]>(cacheKey);
    if (cached) return res.json({ success: true, data: cached });

    const districtEntries = sido
      ? Object.entries(DISTRICT_CODES).filter(([name]) => name.startsWith(sido + ' '))
      : Object.entries(DISTRICT_CODES);

    const results = await Promise.allSettled(
      districtEntries.map(async ([districtName, code]) => {
        // ✅ 월별 공유 캐시 활용 (district-summary 에서 이미 불러온 달은 캐시 히트)
        const txArrays = await Promise.all(
          monthList.map(async ym => {
            const key = txCacheKey(code, ym, 'sale');
            let txs = cache.get<Transaction[]>(key);
            if (!txs) {
              txs = await fetchSaleTransactions(code, ym);
              if (txs.length > 0) cache.set(key, txs, TTL.TRANSACTION);
            }
            return txs ?? [];
          }),
        );
        const txs = txArrays.flat();
        const stats = aggregateByComplex(txs);
        return Array.from(stats.values()).map(s => ({
          complexName: s.complexName,
          neighborhood: s.neighborhood,
          district: districtName,
          avgPrice: s.avgPrice,
          minPrice: s.minPrice,
          maxPrice: s.maxPrice,
          transactionCount: s.transactions.length,
          recentTransactions: s.transactions.slice(0, 3),
        }));
      }),
    );

    type ComplexEntry = {
      complexName: string; neighborhood: string; district: string;
      avgPrice: number; minPrice: number; maxPrice: number;
      transactionCount: number; recentTransactions: Transaction[];
    };
    const allComplexes = (results
      .filter(r => r.status === 'fulfilled') as PromiseFulfilledResult<ComplexEntry[]>[])
      .flatMap(r => r.value);

    const top = allComplexes
      .sort((a, b) => b.maxPrice - a.maxPrice)
      .slice(0, limitNum);

    if (top.length > 0) cache.set(cacheKey, top, TTL.DISTRICT);

    return res.json({ success: true, data: top });
  } catch (err) {
    console.error('[/api/transactions/top-complexes]', err);
    return res.status(500).json({ success: false, error: '최고가 단지 조회 실패' });
  }
});

/**
 * GET /api/transactions/national-stats
 * 전국 실거래 요약 통계
 *
 * ✅ 최적화: 월별 공유 캐시 활용으로 top-complexes 완료 후 거의 대부분 캐시 히트
 */
router.get('/national-stats', async (_req: Request, res: Response) => {
  try {
    const cacheKey = 'national-stats:latest';
    const cached = cache.get<unknown>(cacheKey);
    if (cached) return res.json({ success: true, data: cached });

    const monthList = getRecentMonths(2);
    const districtEntries = Object.entries(DISTRICT_CODES);

    const results = await Promise.allSettled(
      districtEntries.map(async ([districtName, code]) => {
        // ✅ 공유 캐시 활용: top-complexes / district-summary 에서 이미 불러온 달은 캐시 히트
        const txArrays = await Promise.all(
          monthList.map(async ym => {
            const key = txCacheKey(code, ym, 'sale');
            let txs = cache.get<Transaction[]>(key);
            if (!txs) {
              txs = await fetchSaleTransactions(code, ym);
              if (txs.length > 0) cache.set(key, txs, TTL.TRANSACTION);
            }
            return txs ?? [];
          }),
        );
        const txs = txArrays.flat();
        return { district: districtName, count: txs.length, prices: txs.map(t => t.price) };
      }),
    );

    const byDistrict = results
      .filter((r): r is PromiseFulfilledResult<{ district: string; count: number; prices: number[] }> => r.status === 'fulfilled')
      .map(r => r.value);

    const totalCount = byDistrict.reduce((s, d) => s + d.count, 0);
    const allPrices = byDistrict.flatMap(d => d.prices);
    const avgPrice = allPrices.length ? Math.round(allPrices.reduce((s, p) => s + p, 0) / allPrices.length) : 0;
    const maxPrice = allPrices.length ? Math.max(...allPrices) : 0;
    const topByVolume = byDistrict.filter(d => d.count > 0).sort((a, b) => b.count - a.count)[0] ?? null;

    const data = {
      totalCount,
      avgPrice,
      maxPrice,
      topDistrict: topByVolume ? { district: topByVolume.district, count: topByVolume.count } : null,
    };

    if (totalCount > 0) cache.set(cacheKey, data, TTL.DISTRICT);
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[/api/transactions/national-stats]', err);
    return res.status(500).json({ success: false, error: '전국 통계 조회 실패' });
  }
});

/**
 * GET /api/transactions/price-trend
 * 지역 월별 평균 매매가 추이 — DB 기반
 */
router.get('/price-trend', async (req: Request, res: Response) => {
  try {
    const { district, districtCode, months = '6' } = req.query as Record<string, string>;
    const code = districtCode ?? DISTRICT_CODES[district];
    if (!code) return res.status(400).json({ success: false, error: '지역 코드가 없습니다.' });

    const rows = await queryTransactions({
      districtCode: code,
      from: sinceMonths(parseInt(months, 10)),
      dealTypes: ['sale'],
    });

    const byMonth = new Map<string, { sum: number; count: number }>();
    for (const r of rows) {
      const ym = r.deal_date.slice(0, 7).replace('-', '');
      const m = byMonth.get(ym) ?? { sum: 0, count: 0 };
      m.sum += r.price;
      m.count++;
      byMonth.set(ym, m);
    }
    const results = [...byMonth.entries()]
      .map(([yearMonth, m]) => ({ yearMonth, avgPrice: Math.round(m.sum / m.count), count: m.count }))
      .sort((a, b) => a.yearMonth.localeCompare(b.yearMonth));

    return res.json({ success: true, data: results });
  } catch (err) {
    console.error('[/api/transactions/price-trend]', err);
    return res.status(500).json({ success: false, error: '추이 조회 실패' });
  }
});

export default router;
