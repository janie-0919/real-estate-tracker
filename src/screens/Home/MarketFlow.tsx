'use client';
import { useMemo } from 'react';
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Cell,
} from 'recharts';
import type { MonthlyPoint } from '@/services/api';
import { formatPrice } from '@/utils/format';
import styles from './MarketFlow.module.scss';

const label = (ym: string) => `${ym.slice(2, 4)}.${ym.slice(5)}`;
const fullLabel = (ym: string) => `${ym.slice(0, 4)}년 ${Number(ym.slice(5))}월`;

interface Row {
  ym: string;
  count: number;
  partial: boolean;
  /** 신고가 끝난 달의 중위가 */
  ppp: number | null;
  /** 진행 중인 달의 중위가 (직전 완료 달에서 이어 그린다) */
  pppPartial: number | null;
}

export default function MarketFlow({ monthly }: { monthly: MonthlyPoint[] }) {
  const rows = useMemo<Row[]>(() => {
    const lastCompleteIdx = monthly.reduce((acc, p, i) => (!p.partial ? i : acc), -1);
    return monthly.map((p, i) => ({
      ym: p.ym,
      count: p.count,
      partial: p.partial,
      ppp: p.partial ? null : p.medianPpp,
      pppPartial: p.partial || i === lastCompleteIdx ? p.medianPpp : null,
    }));
  }, [monthly]);

  // 눈금이 깔끔하게 떨어지도록 500만원 단위로 맞춘다
  const pppValues = monthly.map(p => p.medianPpp).filter((v): v is number => v !== null);
  const pppDomain: [number, number] = pppValues.length
    ? [Math.floor((Math.min(...pppValues) - 100) / 500) * 500, Math.ceil((Math.max(...pppValues) + 100) / 500) * 500]
    : [0, 1];
  const pppTicks = Array.from(
    { length: Math.max(1, Math.round((pppDomain[1] - pppDomain[0]) / 500) + 1) },
    (_, i) => pppDomain[0] + i * 500,
  );

  const complete = monthly.filter(p => !p.partial && p.medianPpp !== null);
  const last = complete[complete.length - 1];
  const prev = complete[complete.length - 2];
  const change = last && prev && prev.medianPpp
    ? Math.round(((last.medianPpp! - prev.medianPpp) / prev.medianPpp) * 1000) / 10
    : null;
  const hasPartial = monthly.some(p => p.partial);

  return (
    <section className={styles.panel} aria-labelledby="flow-title">
      <div className={styles.head}>
        <div>
          <h2 id="flow-title" className={styles.title}>서울 시장 흐름</h2>
          <p className={styles.sub}>최근 12개월 · 월별 거래량(막대)과 1평당 중위가(선)</p>
        </div>
        {last && (
          <div className={styles.summary}>
            <span className={styles.summaryLabel}>{fullLabel(last.ym)} 1평당 중위가</span>
            <span className={styles.summaryValue}>
              {formatPrice(last.medianPpp!).replace(/만원$/, '만')}
              {change !== null && change !== 0 && (
                <span className={change > 0 ? styles.up : styles.down}>
                  {' '}{change > 0 ? '▲' : '▼'} {Math.abs(change).toFixed(1)}%
                </span>
              )}
            </span>
            <span className={styles.summaryLabel}>전월({fullLabel(prev?.ym ?? last.ym)}) 대비</span>
          </div>
        )}
      </div>

      <div className={styles.chart}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="rgba(255,255,255,0.12)" vertical={false} />
            <XAxis
              dataKey="ym"
              tickFormatter={label}
              tick={{ fill: 'rgba(255,255,255,0.7)', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              yAxisId="count"
              orientation="left"
              tick={{ fill: 'rgba(255,255,255,0.7)', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              width={44}
              tickFormatter={(v: number) => v.toLocaleString()}
            />
            <YAxis
              yAxisId="ppp"
              orientation="right"
              domain={pppDomain}
              ticks={pppTicks}
              tick={{ fill: 'rgba(255,255,255,0.7)', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              width={52}
              tickFormatter={(v: number) => `${Math.round(v).toLocaleString()}`}
            />
            <Tooltip
              cursor={{ fill: 'rgba(255,255,255,0.05)' }}
              contentStyle={{ background: '#19399f', border: '1px solid rgba(255,255,255,0.25)', borderRadius: 4, color: '#fff', fontSize: 13 }}
              // 항목 글자색은 막대/선의 색(어두운 기본값)을 따라가므로 따로 지정해야 남색 배경에서 읽힌다
              itemStyle={{ color: '#ffffff' }}
              labelStyle={{ color: '#ffffff', fontWeight: 600, marginBottom: 4 }}
              labelFormatter={(ym: string) => {
                const p = monthly.find(m => m.ym === ym);
                return `${fullLabel(ym)}${p?.partial ? ' (신고 진행 중)' : ''}`;
              }}
              formatter={(value: number, name: string) =>
                name === '거래량' ? [`${value.toLocaleString()}건`, name] : [`${value.toLocaleString()}만`, name]}
            />
            <Bar yAxisId="count" dataKey="count" name="거래량" radius={[2, 2, 0, 0]} maxBarSize={28} isAnimationActive={false}>
              {rows.map(r => (
                <Cell key={r.ym} fill={r.partial ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.34)'} />
              ))}
            </Bar>
            <Line
              yAxisId="ppp" dataKey="ppp" name="1평당 중위가" stroke="#ffffff" strokeWidth={2}
              dot={{ r: 3, fill: '#ffffff', strokeWidth: 0 }} connectNulls={false} isAnimationActive={false}
            />
            <Line
              yAxisId="ppp" dataKey="pppPartial" name="1평당 중위가" stroke="#ffffff" strokeWidth={2}
              strokeDasharray="4 4" dot={{ r: 3, fill: '#142d7a', stroke: '#ffffff', strokeWidth: 1.5 }}
              connectNulls={false} isAnimationActive={false} legendType="none"
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <p className={styles.note}>
        {hasPartial && '점선·흐린 막대는 신고가 끝나지 않은 달입니다. 거래량이 실제보다 적게 보이며, 중위가는 시간이 지나며 조금 달라질 수 있습니다. '}
        왼쪽 축은 거래 건수, 오른쪽 축은 1평당 중위가(만원)입니다.
      </p>
    </section>
  );
}
