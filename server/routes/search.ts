/**
 * GET /api/search?q=래미안&district=서울 강남구&limit=30
 *
 * 외부 API를 호출하지 않고 Supabase `transactions` 테이블만 조회한다.
 * 단지명으로 바로 검색되며, district는 선택 필터다.
 * 결과는 (단지, 구, 동) 단위로 묶어 최근 거래 몇 건과 가격 범위를 함께 준다.
 */
import { Router, type Request, type Response } from 'express';
import { supabaseAdmin } from '../services/supabaseAdmin.js';

const router = Router();

interface Row {
  id: string; deal_type: string; complex_name: string; district: string; neighborhood: string;
  price: number; monthly_rent: number | null; area: number; floor: number | null; deal_date: string;
}

router.get('/', async (req: Request, res: Response) => {
  const q = String(req.query.q ?? '').trim();
  const district = String(req.query.district ?? '').trim();
  const limit = Math.min(Math.max(Number(req.query.limit ?? 30), 1), 100);

  if (q.length < 2) {
    return res.status(400).json({ success: false, error: '검색어는 2자 이상 입력하세요.' });
  }
  if (!supabaseAdmin) {
    return res.status(503).json({ success: false, error: 'DB가 설정되지 않았습니다.' });
  }

  // %, _ 는 LIKE 와일드카드이므로 이스케이프
  const pattern = `%${q.replace(/[\\%_]/g, ch => `\\${ch}`)}%`;
  let query = supabaseAdmin
    .from('transactions')
    .select('id, deal_type, complex_name, district, neighborhood, price, monthly_rent, area, floor, deal_date')
    .ilike('complex_name', pattern)
    .order('deal_date', { ascending: false })
    .limit(500);
  if (district) query = query.eq('district', district);

  const { data, error } = await query;
  if (error) {
    console.error('[/api/search]', error);
    return res.status(500).json({ success: false, error: '검색 실패' });
  }

  const groups = new Map<string, {
    complexName: string; district: string; neighborhood: string;
    saleCount: number; minSale: number; maxSale: number; latestDate: string; recent: Row[];
  }>();
  for (const r of (data ?? []) as Row[]) {
    const key = `${r.complex_name}|${r.district}|${r.neighborhood}`;
    let g = groups.get(key);
    if (!g) {
      g = { complexName: r.complex_name, district: r.district, neighborhood: r.neighborhood,
            saleCount: 0, minSale: Infinity, maxSale: 0, latestDate: r.deal_date, recent: [] };
      groups.set(key, g);
    }
    if (r.deal_type === 'sale') {
      g.saleCount++;
      g.minSale = Math.min(g.minSale, r.price);
      g.maxSale = Math.max(g.maxSale, r.price);
    }
    if (g.recent.length < 3) g.recent.push(r);
  }

  const results = [...groups.values()]
    .map(g => ({ ...g, minSale: g.saleCount ? g.minSale : 0 }))
    .sort((a, b) => b.latestDate.localeCompare(a.latestDate))
    .slice(0, limit);

  // 빈 결과는 캐시하지 않는다: 수집이 진행되면 곧 채워지는데, 빈 응답이 엣지에 남으면 계속 '없음'으로 보인다
  res.set('Cache-Control', results.length === 0 ? 'no-store' : 'public, s-maxage=60, stale-while-revalidate=300');
  return res.json({ success: true, data: results });
});

export default router;
