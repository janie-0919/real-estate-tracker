/**
 * 주목할 거래 (DB 기반)
 *
 * 최근 2주 매매 중 같은 단지·같은 면적(㎡ 반올림 기준)의 과거 거래와 비교해
 *   - high : 최근 4개월 내 그 면적의 최고가를 넘은 거래 (과거 거래 3건 이상)
 *   - drop : 직전 거래보다 5% 이상 싸게 팔린 거래
 * 를 골라낸다. 외부 API는 호출하지 않는다.
 */
import { supabaseAdmin } from './supabaseAdmin.js';

const PAGE = 1000;
const HISTORY_DAYS = 120;     // 비교 대상 기간 (약 4개월). 길게 잡으면 조회가 느려진다
const RECENT_DAYS = 14;       // 주목 대상 기간
const DROP_RATIO = 0.95;      // 직전 거래 대비 5% 이상 하락
const MIN_PRIOR_FOR_HIGH = 3; // 거래가 적은 단지가 신고가로 잡히는 것을 막는다
// 층·동·거래 조건 차이나 특수 거래로 보이는 극단값(±30% 초과)은 제외한다
const MAX_ABS_CHANGE = 30;
const LIMIT = 6;

export interface Highlight {
  id: string;
  kind: 'high' | 'drop';
  complexName: string;
  district: string;
  neighborhood: string;
  area: number;
  floor: number | null;
  price: number;
  dealDate: string;
  prevPrice: number;
  prevDate: string;
  /** 직전 거래 대비 변동률(%) */
  changePct: number;
}

interface Row {
  id: string; complex_name: string; district: string; neighborhood: string;
  price: number; area: number | string; floor: number | null; deal_date: string;
}

function kstDate(offsetDays = 0): string {
  return new Date(Date.now() + 9 * 3600_000 - offsetDays * 86400_000).toISOString().slice(0, 10);
}

async function fetchHistory(since: string): Promise<Row[]> {
  const db = supabaseAdmin!;
  const base = () => db
    .from('transactions')
    .select('id, complex_name, district, neighborhood, price, area, floor, deal_date', { count: 'exact' })
    .eq('deal_type', 'sale')
    .gte('deal_date', since)
    .order('deal_date', { ascending: false })
    .order('id');

  const first = await base().range(0, PAGE - 1);
  if (first.error) throw new Error(`transactions 조회 실패: ${first.error.message}`);
  const pages = await Promise.all(
    Array.from({ length: Math.max(0, Math.ceil((first.count ?? 0) / PAGE) - 1) }, async (_, i) => {
      const from = (i + 1) * PAGE;
      const r = await base().range(from, from + PAGE - 1);
      if (r.error) throw new Error(`transactions 조회 실패: ${r.error.message}`);
      return (r.data ?? []) as Row[];
    }),
  );
  return [...((first.data ?? []) as Row[]), ...pages.flat()];
}

export async function computeHighlights(): Promise<Highlight[]> {
  if (!supabaseAdmin) throw new Error('Supabase 미설정');

  const recentFrom = kstDate(RECENT_DAYS - 1);
  const rows = await fetchHistory(kstDate(HISTORY_DAYS));

  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const key = `${r.district}|${r.complex_name}|${Math.round(Number(r.area))}`;
    const list = groups.get(key) ?? [];
    list.push(r);
    groups.set(key, list);
  }

  const found: Highlight[] = [];
  for (const list of groups.values()) {
    list.sort((a, b) => (a.deal_date < b.deal_date ? -1 : a.deal_date > b.deal_date ? 1 : a.id < b.id ? -1 : 1));
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (t.deal_date >= recentFrom && i > 0) {
        // 같은 날 거래는 비교 대상에서 제외 (선후를 알 수 없다)
        let j = i - 1;
        while (j >= 0 && list[j].deal_date === t.deal_date) j--;
        if (j >= 0) {
          const prev = list[j];
          const priorCount = j + 1;
          const maxBefore = Math.max(...list.slice(0, j + 1).map(x => x.price));
          const base = {
            id: t.id, complexName: t.complex_name, district: t.district, neighborhood: t.neighborhood,
            area: Number(t.area), floor: t.floor, price: t.price, dealDate: t.deal_date,
            prevPrice: prev.price, prevDate: prev.deal_date,
            changePct: Math.round(((t.price - prev.price) / prev.price) * 1000) / 10,
          };
          if (Math.abs(base.changePct) > MAX_ABS_CHANGE) continue;
          if (priorCount >= MIN_PRIOR_FOR_HIGH && t.price > maxBefore) found.push({ ...base, kind: 'high' });
          else if (t.price <= prev.price * DROP_RATIO) found.push({ ...base, kind: 'drop' });
        }
      }
    }
  }

  // 최신 계약일 순(같으면 고가 순). 변동 폭 순으로 정렬하면 오기·특수 거래가 위로 올라오므로 쓰지 않는다.
  // 신고가와 하락이 한쪽으로 쏠리지 않게 번갈아 담는다.
  const recentFirst = (a: Highlight, b: Highlight) =>
    a.dealDate === b.dealDate ? b.price - a.price : a.dealDate < b.dealDate ? 1 : -1;
  const highs = found.filter(f => f.kind === 'high').sort(recentFirst);
  const drops = found.filter(f => f.kind === 'drop').sort(recentFirst);
  const out: Highlight[] = [];
  for (let i = 0; out.length < LIMIT && (i < highs.length || i < drops.length); i++) {
    if (i < highs.length) out.push(highs[i]);
    if (out.length < LIMIT && i < drops.length) out.push(drops[i]);
  }
  return out;
}
