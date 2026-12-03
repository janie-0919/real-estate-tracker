import type { MonthlyPoint } from '@/services/api';

interface Props {
  points: MonthlyPoint[];
  width?: number;
  height?: number;
}

/**
 * 12개월 추이 미니 차트. 배경 막대는 거래량, 선은 1평당 중위가.
 * 신고가 덜 끝난 달(partial)은 건수가 적으므로 막대를 흐리게, 선은 점선으로 그린다.
 */
export default function Sparkline({ points, width = 132, height = 36 }: Props) {
  const n = points.length;
  if (n < 2) return null;
  const pad = 3;
  const step = (width - pad * 2) / (n - 1);
  const x = (i: number) => pad + i * step;

  const prices = points.map(p => p.medianPpp).filter((v): v is number => v !== null);
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const y = (v: number) => (hi === lo ? height / 2 : pad + (1 - (v - lo) / (hi - lo)) * (height - pad * 2 - 6));

  // 막대는 완료된 달의 최대 거래량 기준으로 키운다 (진행 중인 달이 기준을 왜곡하지 않게)
  const maxCount = Math.max(1, ...points.filter(p => !p.partial).map(p => p.count));
  const barW = Math.max(2, step * 0.55);

  const solid: string[] = [];
  const dashed: string[] = [];
  points.forEach((p, i) => {
    if (p.medianPpp === null) return;
    const pt = `${x(i).toFixed(1)},${y(p.medianPpp).toFixed(1)}`;
    if (p.partial) {
      // 점선은 마지막 완료 달에서 이어서 시작
      if (dashed.length === 0 && solid.length) dashed.push(solid[solid.length - 1]);
      dashed.push(pt);
    } else {
      solid.push(pt);
    }
  });

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="최근 12개월 추이">
      {points.map((p, i) => {
        const h = Math.min(1, p.count / maxCount) * 12;
        return (
          <rect
            key={p.ym}
            x={x(i) - barW / 2}
            y={height - h}
            width={barW}
            height={h}
            fill="currentColor"
            opacity={p.partial ? 0.12 : 0.22}
          />
        );
      })}
      {solid.length > 1 && (
        <polyline points={solid.join(' ')} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
      )}
      {dashed.length > 1 && (
        <polyline points={dashed.join(' ')} fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="2 3" strokeLinecap="round" />
      )}
    </svg>
  );
}
