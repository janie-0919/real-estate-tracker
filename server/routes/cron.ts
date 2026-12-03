/**
 * 외부 스케줄러(GitHub Actions)가 호출하는 백그라운드 작업 엔드포인트
 *
 * POST /api/cron/ingest             — 공공 API → transactions 테이블 수집
 * POST /api/cron/refresh-dashboard  — transactions 를 집계해 대시보드 스냅샷 저장
 *
 * Vercel Hobby 플랜은 Cron이 하루 1회로 제한되어 Vercel Cron 대신 사용.
 * x-cron-secret 헤더가 CRON_SECRET 환경변수와 일치해야 실행된다.
 */
import { Router, type Request, type Response } from 'express';
import { runIngest } from '../services/ingest.js';
import { refreshSnapshot } from '../services/dashboardSnapshot.js';
import { cache } from '../services/cache.js';

const router = Router();

router.post('/refresh-dashboard', async (req: Request, res: Response) => {
  const expected = process.env.CRON_SECRET;
  if (!expected || req.header('x-cron-secret') !== expected) {
    return res.status(401).json({ success: false, error: 'unauthorized' });
  }
  try {
    const data = await refreshSnapshot();
    if (data.empty) {
      return res.status(502).json({ success: false, error: '집계 결과가 비어 있어 갱신하지 않음 (수집 상태 확인)' });
    }
    cache.delete('dashboard:db:v3');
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
