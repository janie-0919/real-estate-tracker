/**
 * 백그라운드 갱신 전용 엔드포인트
 *
 * POST /api/cron/refresh-dashboard
 *
 * 무거운 대시보드 집계(computeDashboardData)를 실제로 실행하고
 * 결과를 인메모리 캐시 + Supabase에 저장한다. 사용자 요청 경로가 아니라
 * 외부 스케줄러(GitHub Actions 등, 주기적으로 curl)가 호출하는 용도.
 * Vercel Hobby 플랜은 Cron이 하루 1회로 제한되어 Vercel Cron 대신 사용.
 *
 * x-cron-secret 헤더가 CRON_SECRET 환경변수와 일치해야 실행된다.
 */
import { Router, type Request, type Response } from 'express';
import { runIngest } from '../services/ingest.js';
import { computeDashboardData, isEmptyDashboard } from '../services/dashboardAggregator.js';
import { cache, TTL } from '../services/cache.js';
import { supabaseAdmin, DASHBOARD_CACHE_TABLE } from '../services/supabaseAdmin.js';

const router = Router();
const MASTER_KEY = 'dashboard:v1';

router.post('/refresh-dashboard', async (req: Request, res: Response) => {
  const expected = process.env.CRON_SECRET;
  const provided = req.header('x-cron-secret');
  if (!expected || provided !== expected) {
    return res.status(401).json({ success: false, error: 'unauthorized' });
  }

  try {
    const data = await computeDashboardData();
    if (isEmptyDashboard(data)) {
      return res.status(502).json({ success: false, error: '집계 결과가 비어 있어 갱신하지 않음 (API 키 확인)' });
    }
    cache.set(MASTER_KEY, data, TTL.MASTER);

    if (supabaseAdmin) {
      const { error } = await supabaseAdmin
        .from(DASHBOARD_CACHE_TABLE)
        .upsert({ key: MASTER_KEY, data, updated_at: new Date().toISOString() });
      if (error) {
        console.error('[/api/cron/refresh-dashboard] Supabase 저장 실패', error);
        return res.status(500).json({ success: false, error: 'Supabase 저장 실패' });
      }
    }

    return res.json({ success: true, refreshedAt: new Date().toISOString() });
  } catch (err) {
    console.error('[/api/cron/refresh-dashboard]', err);
    return res.status(500).json({ success: false, error: '대시보드 갱신 실패' });
  }
});

/**
 * POST /api/cron/ingest?max=40&months=12&seoul=1
 * 쿼터 안에서 일부만 수집해 transactions 테이블을 채운다 (이어받기 가능).
 */
router.post('/ingest', async (req: Request, res: Response) => {
  const expected = process.env.CRON_SECRET;
  if (!expected || req.header('x-cron-secret') !== expected) {
    return res.status(401).json({ success: false, error: 'unauthorized' });
  }
  try {
    const report = await runIngest({
      maxCalls: Math.min(Number(req.query.max ?? 40), 100),
      months: Number(req.query.months ?? 12),
      seoulOnly: req.query.seoul === '1',
      maxMs: 22_000, // Vercel maxDuration(30s) 안에 끝내기 위한 여유
    });
    return res.json({ success: true, report });
  } catch (err) {
    console.error('[/api/cron/ingest]', err);
    return res.status(500).json({ success: false, error: '수집 실패' });
  }
});

export default router;
