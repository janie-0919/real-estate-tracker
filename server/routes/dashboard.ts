/**
 * 대시보드 통합 API
 *
 * GET /api/dashboard
 *
 * 외부 공공 API를 호출하지 않는다. 수집기(services/ingest.ts)가 채운
 * Supabase `transactions` 테이블을 집계해서 응답한다.
 *   1. 인메모리 캐시 (같은 컨테이너가 살아있는 동안)
 *   2. DB 집계 (보통 수백 ms)
 * 데이터가 비어 있으면(수집 전) 0으로 채운 응답을 짧게만 캐시한다.
 */
import { Router, type Request, type Response } from 'express';
import type { DashboardData } from '../services/dashboardAggregator.js';
import { computeDashboardFromDb } from '../services/dashboardFromDb.js';
import { cache } from '../services/cache.js';

const router = Router();

const MASTER_KEY = 'dashboard:db:v1';
const TTL_FULL_MS = 1000 * 60 * 10;   // 데이터가 있을 때: 10분
const TTL_EMPTY_MS = 1000 * 30;       // 비었을 때: 30초 (수집되면 빨리 반영)

router.get('/', async (_req: Request, res: Response) => {
  try {
    const memCached = cache.get<DashboardData>(MASTER_KEY);
    if (memCached) {
      res.set('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
      return res.json({ success: true, data: memCached, cached: true, source: 'memory' });
    }

    const data = await computeDashboardFromDb();
    const empty = data.nationalStats.totalCount === 0;
    cache.set(MASTER_KEY, data, empty ? TTL_EMPTY_MS : TTL_FULL_MS);
    res.set('Cache-Control', empty ? 'no-store' : 'public, s-maxage=300, stale-while-revalidate=3600');
    return res.json({ success: true, data, cached: false, source: 'db', empty });
  } catch (err) {
    console.error('[/api/dashboard]', err);
    res.set('Cache-Control', 'no-store');
    return res.status(500).json({ success: false, error: '대시보드 데이터 조회 실패' });
  }
});

export default router;
