/**
 * 대시보드 통합 API
 *
 * GET /api/dashboard
 *
 * 외부 공공 API를 호출하지 않는다. 수집 직후 cron(/api/cron/refresh-dashboard)이 계산해
 * Supabase `dashboard_cache` 에 저장한 스냅샷을 읽는다.
 *   1. 인메모리 캐시 (같은 컨테이너가 살아있는 동안)
 *   2. 저장된 스냅샷 (빠름)
 *   3. 스냅샷이 없을 때만 즉석 계산 (느리다. 12개월 치를 읽는다)
 */
import { Router, type Request, type Response } from 'express';
import type { DashboardData } from '../services/dashboardFromDb.js';
import { loadSnapshot, refreshSnapshot } from '../services/dashboardSnapshot.js';
import { computeHighlights, type Highlight } from '../services/highlightsFromDb.js';
import { cache } from '../services/cache.js';

const router = Router();

const MASTER_KEY = 'dashboard:db:v3';
const TTL_FULL_MS = 1000 * 60 * 10;   // 데이터가 있을 때: 10분
const TTL_EMPTY_MS = 1000 * 30;       // 비었을 때: 30초 (수집되면 빨리 반영)

router.get('/', async (_req: Request, res: Response) => {
  try {
    const memCached = cache.get<DashboardData>(MASTER_KEY);
    if (memCached) {
      res.set('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
      return res.json({ success: true, data: memCached, cached: true, source: 'memory' });
    }

    const snap = await loadSnapshot();
    const source = snap ? 'snapshot' : 'live';
    const data = snap ? snap.data : await refreshSnapshot();
    const empty = data.empty;
    cache.set(MASTER_KEY, data, empty ? TTL_EMPTY_MS : TTL_FULL_MS);
    res.set('Cache-Control', empty ? 'no-store' : 'public, s-maxage=300, stale-while-revalidate=3600');
    return res.json({ success: true, data, cached: false, source, empty });
  } catch (err) {
    console.error('[/api/dashboard]', err);
    res.set('Cache-Control', 'no-store');
    return res.status(500).json({ success: false, error: '대시보드 데이터 조회 실패' });
  }
});

/**
 * GET /api/dashboard/highlights
 * 주목할 거래: 최근 2주 매매 중 신고가·큰 폭 하락 거래
 */
const HL_KEY = 'dashboard:highlights:v1';
router.get('/highlights', async (_req: Request, res: Response) => {
  try {
    let items = cache.get<Highlight[]>(HL_KEY);
    if (!items) {
      items = await computeHighlights();
      cache.set(HL_KEY, items, items.length ? TTL_FULL_MS : TTL_EMPTY_MS);
    }
    res.set('Cache-Control', items.length ? 'public, s-maxage=300, stale-while-revalidate=3600' : 'no-store');
    return res.json({ success: true, data: items });
  } catch (err) {
    console.error('[/api/dashboard/highlights]', err);
    res.set('Cache-Control', 'no-store');
    return res.status(500).json({ success: false, error: '주목할 거래 조회 실패' });
  }
});

export default router;
