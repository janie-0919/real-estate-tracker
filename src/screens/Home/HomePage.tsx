'use client';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@/compat/router';
import { parseSearchQuery, buildListingsUrl, buildSearchUrl } from '@/utils/search';
import { api, type DashboardData, type DistrictSummaryRow, type RecentTransaction, type Highlight } from '@/services/api';
import { formatPrice } from '@/utils/format';
import { useDashboard } from '@/hooks/useDashboard';
import { useFavoriteDistricts } from '@/hooks/useFavoriteDistricts';
import { Skeleton } from '@/components/ui/Skeleton';
import MarketFlow from './MarketFlow';
import Sparkline from './Sparkline';
import ApartmentIllustration from './ApartmentIllustration';
import styles from './HomePage.module.scss';

const REGION_DEFAULT_COUNT = 5;
const DEFAULT_RECENT_DISTRICTS = ['서울 강남구', '서울 마포구', '서울 용산구'];
const MAX_RECENT_TABS = 4;
const HIGHLIGHT_VISIBLE = 6;
const SQM_PER_PYEONG = 3.3058;

type DealType = 'sale' | 'lease' | 'monthly';
const DEAL_LABEL: Record<DealType, string> = { sale: '매매', lease: '전세', monthly: '월세' };
type SortKey = 'count' | 'avgPrice' | 'medianPpp' | 'changePct';

/** 표 안에서는 '만원' 대신 '만'으로 통일 (예: 3,081만, 1억 109만) */
const won = (manwon: number) => formatPrice(manwon).replace(/만원$/, '만');

const shortName = (district: string) => district.replace('서울 ', '');

/** 'YYYY-MM-DD' → 'MM.DD' */
const shortDate = (d: string) => d.slice(5).replace('-', '.');

function formatFetchedAt(iso: string | null): string | null {
  if (!iso) return null;
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? '';
  return `${get('year')}.${get('month')}.${get('day')} ${get('hour')}:${get('minute')}`;
}

function daysAgo(dateStr: string): string {
  const days = Math.floor((Date.now() - new Date(dateStr).getTime()) / 86400000);
  if (days <= 0) return '오늘';
  if (days < 7) return `${days}일 전`;
  if (days < 30) return `${Math.floor(days / 7)}주 전`;
  return `${Math.floor(days / 30)}개월 전`;
}

/** 상승=빨강, 하락=파랑. 가격이 아니라 '변화'에만 색을 쓴다. */
function Change({ pct, suffix = '전월 대비' }: { pct: number | null; suffix?: string }) {
  if (pct === null) return <span className={styles.changeNone} title="비교하는 두 구간 중 거래가 30건 미만이라 변화율을 계산하지 않았습니다">표본 적음</span>;
  if (pct === 0) return <span className={styles.changeNone}>변동 없음 {suffix}</span>;
  const up = pct > 0;
  return (
    <span className={up ? styles.up : styles.down}>
      <span aria-hidden>{up ? '▲' : '▼'}</span> {Math.abs(pct).toFixed(1)}%
      <span className={styles.changeSuffix}> {suffix}</span>
    </span>
  );
}

function pricePerPyeong(t: RecentTransaction): string {
  if (t.dealType !== 'sale' || !t.area) return '—';
  return won(Math.round(t.price / (t.area / SQM_PER_PYEONG)));
}

function PrevDiff({ t }: { t: RecentTransaction }) {
  if (t.prevPrice === null) return <span className={styles.muted}>—</span>;
  const diff = t.price - t.prevPrice;
  if (diff === 0) return <span className={styles.muted}>보합</span>;
  return (
    <span className={diff > 0 ? styles.up : styles.down}>
      <span aria-hidden>{diff > 0 ? '▲' : '▼'}</span> {won(Math.abs(diff))}
    </span>
  );
}

// ── 최근 실거래 (지역 탭 하나 + 거래유형 하나) ─────────────────────
function RecentTransactions({ districts }: { districts: string[] }) {
  const [districtTab, setDistrictTab] = useState(districts[0]);
  const [deal, setDeal] = useState<DealType>('sale');
  const district = districts.includes(districtTab) ? districtTab : districts[0];

  const { data, isLoading, isError } = useQuery({
    queryKey: ['recent-tx', district, deal],
    queryFn: () => api.getRecentByDistrict({ district, dealType: deal, limit: 8 }),
    staleTime: 1000 * 60 * 5,
    refetchOnWindowFocus: false,
  });

  const priceHeader = deal === 'sale' ? '거래가' : deal === 'lease' ? '보증금' : '보증금 / 월세';

  return (
    <section className={styles.panel} aria-labelledby="recent-title">
      <div className={styles.panelHead}>
        <h2 id="recent-title" className={styles.panelTitle}>최근 실거래</h2>
        <div className={styles.segment} role="tablist" aria-label="거래유형">
          {(Object.keys(DEAL_LABEL) as DealType[]).map(type => (
            <button
              key={type}
              role="tab"
              aria-selected={deal === type}
              className={`${styles.segmentBtn} ${deal === type ? styles.segmentActive : ''}`}
              onClick={() => setDeal(type)}
            >
              {DEAL_LABEL[type]}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.tabs} role="tablist" aria-label="지역">
        {districts.map(d => (
          <button
            key={d}
            role="tab"
            aria-selected={d === district}
            className={`${styles.tab} ${d === district ? styles.tabActive : ''}`}
            onClick={() => setDistrictTab(d)}
          >
            {shortName(d)}
          </button>
        ))}
      </div>

      <div className={styles.tableScroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th className={styles.left}>단지</th>
              <th className={styles.num}>전용면적</th>
              <th className={styles.num}>층</th>
              <th className={styles.num}>{priceHeader}</th>
              <th className={styles.num}>1평당</th>
              <th className={styles.num}>직전 거래 대비</th>
              <th className={styles.num}>계약</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={i} aria-hidden>
                  <td colSpan={7}><Skeleton height={20} /></td>
                </tr>
              ))
            ) : (data ?? []).length === 0 ? (
              <tr>
                <td colSpan={7} className={styles.empty}>
                  {isError ? '불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' : `${shortName(district)}의 ${DEAL_LABEL[deal]} 거래 데이터가 아직 없습니다.`}
                </td>
              </tr>
            ) : (
              (data ?? []).map(t => (
                <tr key={t.id}>
                  <td className={styles.left}>
                    <Link
                      to={`/complex-detail?name=${encodeURIComponent(t.complexName)}&district=${encodeURIComponent(t.district)}`}
                      className={styles.complexLink}
                    >
                      {t.complexName}
                    </Link>
                    <span className={styles.sub}>
                      {t.neighborhood}{t.buildYear ? ` · ${t.buildYear}년` : ''}
                    </span>
                  </td>
                  <td className={styles.num}>{t.area.toFixed(1)}㎡</td>
                  <td className={styles.num}>{t.floor}층</td>
                  <td className={`${styles.num} ${styles.strong}`}>
                    {t.dealType === 'monthly' && t.monthlyRent
                      ? `${formatPrice(t.price)} / ${t.monthlyRent.toLocaleString()}만`
                      : formatPrice(t.price)}
                  </td>
                  <td className={styles.num}>{pricePerPyeong(t)}</td>
                  <td className={styles.num}><PrevDiff t={t} /></td>
                  <td className={`${styles.num} ${styles.muted}`}>{daysAgo(t.dealDate)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className={styles.panelFoot}>
        <Link
          to={`/listings?district=${encodeURIComponent(district)}${deal === 'sale' ? '' : `&deal=${deal}`}`}
          className={styles.seeAll}
        >
          {shortName(district)} 실거래 전체 보기 →
        </Link>
      </div>
    </section>
  );
}

// ── 구별 현황 ───────────────────────────────────────────────────
function DistrictTable({ rows, loading }: { rows: DistrictSummaryRow[]; loading: boolean }) {
  const [sortKey, setSortKey] = useState<SortKey>('avgPrice');
  const [desc, setDesc] = useState(true);
  const [showAll, setShowAll] = useState(false);

  const sorted = useMemo(() => {
    const val = (r: DistrictSummaryRow) =>
      sortKey === 'changePct' ? r.changePct ?? -Infinity : sortKey === 'medianPpp' ? r.medianPpp ?? -Infinity : r[sortKey];
    return [...rows].sort((a, b) => (desc ? val(b) - val(a) : val(a) - val(b)));
  }, [rows, sortKey, desc]);

  const visible = showAll ? sorted : sorted.slice(0, REGION_DEFAULT_COUNT);
  // 막대 길이는 최고 평균가 대비 비율 (0부터 시작해야 가격 차이가 실제 비율로 보인다)
  const maxAvg = Math.max(1, ...rows.map(r => r.avgPrice));
  const barWidth = (v: number) => (v / maxAvg) * 100;

  const onSort = (key: SortKey) => {
    if (key === sortKey) setDesc(d => !d);
    else { setSortKey(key); setDesc(true); }
  };
  const th = (key: SortKey, label: string, align: 'num' | 'left' = 'num') => (
    <th className={styles[align]} aria-sort={sortKey === key ? (desc ? 'descending' : 'ascending') : 'none'}>
      <button className={styles.sortBtn} onClick={() => onSort(key)}>
        {label}<span aria-hidden className={styles.sortMark}>{sortKey === key ? (desc ? '↓' : '↑') : ''}</span>
      </button>
    </th>
  );

  return (
    <section className={styles.panel} aria-labelledby="district-title">
      <div className={styles.panelHead}>
        <div>
          <h2 id="district-title" className={styles.panelTitle}>구별 현황</h2>
          <p className={styles.panelSub}>최근 30일 · 열 제목을 누르면 정렬됩니다 · 전월 대비는 1평당 중위가 기준</p>
        </div>
      </div>
      <div className={styles.tableScroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th className={styles.left}>지역</th>
              {th('count', '거래 건수')}
              {th('avgPrice', '평균 실거래가', 'left')}
              {th('medianPpp', '1평당 중위가')}
              {th('changePct', '전월 대비')}
              <th className={styles.num}>최저가</th>
              <th className={styles.num}>최고가</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: REGION_DEFAULT_COUNT }).map((_, i) => (
                <tr key={i} aria-hidden><td colSpan={7}><Skeleton height={20} /></td></tr>
              ))
            ) : visible.map(r => (
              <tr key={r.district}>
                <td className={styles.left}>
                  <Link to={`/listings?district=${encodeURIComponent(r.district)}`} className={styles.complexLink}>
                    {shortName(r.district)}
                  </Link>
                </td>
                <td className={styles.num}>{r.count > 0 ? `${r.count.toLocaleString()}건` : '—'}</td>
                <td className={styles.left}>
                  <span className={styles.avgCell}>
                    <span className={styles.strong}>{r.avgPrice > 0 ? formatPrice(r.avgPrice) : '—'}</span>
                    <span className={styles.bar} aria-hidden>
                      <span className={styles.barFill} style={{ width: `${r.avgPrice > 0 ? barWidth(r.avgPrice) : 0}%` }} />
                    </span>
                  </span>
                </td>
                <td className={styles.num}>{r.medianPpp ? won(r.medianPpp) : '—'}</td>
                <td className={styles.num}><Change pct={r.changePct} suffix="" /></td>
                <td className={styles.num}>{r.minPrice > 0 ? formatPrice(r.minPrice) : '—'}</td>
                <td className={styles.num}>{r.maxPrice > 0 ? formatPrice(r.maxPrice) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > REGION_DEFAULT_COUNT && (
        <div className={styles.panelFoot}>
          <button className={styles.linkBtn} onClick={() => setShowAll(v => !v)}>
            {showAll ? '접기' : `${rows.length}개 구 전체 보기 →`}
          </button>
        </div>
      )}
    </section>
  );
}

// ── 주목할 거래 ─────────────────────────────────────────────────
function HighlightsPanel() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['highlights'],
    queryFn: () => api.getHighlights(),
    staleTime: 1000 * 60 * 10,
    refetchOnWindowFocus: false,
  });

  return (
    <section className={styles.panel} aria-labelledby="hl-title">
      <div className={styles.panelHead}>
        <div>
          <h2 id="hl-title" className={styles.panelTitle}>주목할 거래</h2>
          <p className={styles.panelSub}>최근 2주 · 같은 단지·면적의 과거 거래와 비교</p>
        </div>
      </div>
      <ul className={styles.hlList}>
        {isLoading ? (
          Array.from({ length: 4 }).map((_, i) => (
            <li key={i} className={styles.hlItem} aria-hidden><Skeleton height={36} /></li>
          ))
        ) : (data ?? []).length === 0 ? (
          <li className={styles.hint}>
            {isError ? '불러오지 못했습니다.' : '최근 2주 동안 눈에 띄는 거래가 없습니다.'}
          </li>
        ) : (
          (data ?? []).slice(0, HIGHLIGHT_VISIBLE).map((h: Highlight) => (
            <li key={h.id} className={styles.hlItem}>
              <span className={`${styles.hlBadge} ${h.kind === 'high' ? styles.hlHigh : styles.hlDrop}`}>
                {h.kind === 'high' ? '▲ 신고가' : '▼ 하락'}
              </span>
              <div className={styles.hlMain}>
                <Link
                  to={`/complex-detail?name=${encodeURIComponent(h.complexName)}&district=${encodeURIComponent(h.district)}`}
                  className={styles.complexLink}
                >
                  {h.complexName}
                </Link>
                <span className={styles.sub}>
                  {shortName(h.district)} {h.neighborhood} · {h.area.toFixed(1)}㎡{h.floor ? ` ${h.floor}층` : ''} · 직전 {won(h.prevPrice)}
                </span>
              </div>
              <div className={styles.hlPrice}>
                <span className={styles.strong}>{won(h.price)}</span>
                <span className={h.changePct > 0 ? styles.up : styles.down}>
                  {h.changePct > 0 ? '+' : '−'}{Math.abs(h.changePct).toFixed(1)}% · {daysAgo(h.dealDate)}
                </span>
              </div>
            </li>
          ))
        )}
      </ul>
      <p className={styles.hlNote}>층·동·거래 조건에 따라 가격이 달라질 수 있어, 직전 거래와의 차이는 참고용입니다.</p>
    </section>
  );
}

// ── 관심 지역 ───────────────────────────────────────────────────
function FavoriteDistricts({ favorites, rows }: { favorites: string[]; rows: DistrictSummaryRow[] }) {
  const items = favorites
    .map(f => rows.find(r => r.district === f))
    .filter((r): r is DistrictSummaryRow => !!r);

  return (
    <section className={styles.panel} aria-labelledby="fav-title">
      <div className={styles.panelHead}>
        <h2 id="fav-title" className={styles.panelTitle}>내 관심 지역</h2>
      </div>
      {items.length === 0 ? (
        <p className={styles.hint}>사이드바의 ‘관심 지역’에서 ‘편집’을 눌러 구를 추가하면 여기에 평균가와 변화가 표시됩니다.</p>
      ) : (
        <ul className={styles.favList}>
          {items.map(r => (
            <li key={r.district}>
              <Link to={`/listings?district=${encodeURIComponent(r.district)}`} className={styles.favRow}>
                <span className={styles.favName}>
                  {shortName(r.district)}
                  <span className={styles.favMeta}>최근 30일 {r.count.toLocaleString()}건</span>
                </span>
                <span className={styles.favSpark}><Sparkline points={r.monthly} /></span>
                <span className={styles.favValue}>{r.medianPpp ? won(r.medianPpp) : '—'}<small>/평</small></span>
                <span className={styles.favChange}><Change pct={r.changePct} suffix="" /></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const QUICK_DISTRICTS = ['서울 강남구', '서울 서초구', '서울 송파구', '서울 마포구', '서울 용산구', '서울 성동구'];

/** 첫 화면 상단: 문구 + 큰 검색창 + 바로가기 + 일러스트 */
function Intro({ fetchedAt, quick }: { fetchedAt: string | null; quick: string[] }) {
  const [value, setValue] = useState('');
  const navigate = useNavigate();

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    const { district, query } = parseSearchQuery(value.trim());
    navigate(query ? buildSearchUrl(district, query) : buildListingsUrl(district, query));
  };

  return (
    <section className={styles.intro} aria-label="아파트 검색">
      <div className={styles.introTop}>
        <span className={styles.introBadge}>서울 25개 자치구 실거래 데이터</span>
        <span className={styles.introUpdated}>
          {fetchedAt && <>{fetchedAt.slice(5)} 업데이트 · </>}
          <Link to="/guide" className={styles.introLink}>데이터 기준</Link>
        </span>
      </div>

      <h1 className={styles.headline}>
        <span className={styles.headlineAccent}>어떤 아파트를</span>
        <span>찾고 계신가요?</span>
      </h1>
      <p className={styles.introSub}>관심 있는 아파트의 실거래가와 가격 흐름을 확인하세요.</p>

      <ApartmentIllustration className={styles.introArt} />

      <form className={styles.introSearch} onSubmit={onSubmit} role="search">
        <input
          type="search"
          value={value}
          onChange={e => setValue(e.target.value)}
          placeholder="아파트명 또는 지역명을 입력하세요."
          aria-label="아파트명 또는 지역명 검색"
        />
        <svg className={styles.introSearchIcon} width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
          <circle cx="11" cy="11" r="7.5" />
          <path d="M21 21l-4.6-4.6" strokeLinecap="round" />
        </svg>
        <button type="submit">검색</button>
      </form>

      <div className={styles.introChips}>
        <span className={styles.introChipsLabel}>바로가기</span>
        {quick.map(d => (
          <Link key={d} to={`/listings?district=${encodeURIComponent(d)}`} className={styles.introChip}>
            {shortName(d)}
          </Link>
        ))}
      </div>
    </section>
  );
}

export default function HomePage({ initialDashboard }: { initialDashboard?: DashboardData }) {
  const { data: dashboard, isLoading } = useDashboard(initialDashboard);
  const { favorites } = useFavoriteDistricts();

  const rows = dashboard?.districtSummary ?? [];
  const kpi = dashboard?.kpi;
  const asOf = dashboard?.asOf;

  // 관심 지역이 첫 화면을 결정한다. 없으면 기본 지역.
  const recentDistricts = useMemo(() => {
    const seoulFavs = favorites.filter(f => f.startsWith('서울 ')).slice(0, MAX_RECENT_TABS);
    return seoulFavs.length > 0 ? seoulFavs : DEFAULT_RECENT_DISTRICTS;
  }, [favorites]);

  const fetchedAt = formatFetchedAt(asOf?.lastFetchedAt ?? null);

  // 바로가기 칩: 관심 지역을 먼저, 모자라면 인기 구로 채운다
  const quickDistricts = useMemo(
    () => [...new Set([...favorites.filter(f => f.startsWith('서울 ')), ...QUICK_DISTRICTS])].slice(0, 6),
    [favorites],
  );

  return (
    <div className={styles.page}>
      <Intro fetchedAt={fetchedAt} quick={quickDistricts} />

      {/* KPI 4 */}
      <section className={styles.kpiGrid} aria-label="핵심 지표">
        {isLoading || !kpi ? (
          Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className={styles.kpiCard} aria-hidden>
              <Skeleton height={14} width="40%" />
              <Skeleton height={32} width="70%" />
              <Skeleton height={14} width="50%" />
            </div>
          ))
        ) : (
          <>
            <div className={styles.kpiCard}>
              <p className={styles.kpiLabel}>최근 30일 거래</p>
              <p className={styles.kpiValue}>{kpi.count.value.toLocaleString()}<small>건</small></p>
              <p className={styles.kpiSub}><Change pct={kpi.count.changePct} /></p>
              {asOf && <p className={styles.kpiBasis}>{shortDate(asOf.changeFrom)}~{shortDate(asOf.changeTo)} 신고 완료분({kpi.count.changeCount.toLocaleString()}건) 기준</p>}
            </div>
            <div className={styles.kpiCard}>
              <p className={styles.kpiLabel}>1평당 중위가</p>
              <p className={styles.kpiValue}>{kpi.medianPpp.value ? won(kpi.medianPpp.value) : '—'}</p>
              <p className={styles.kpiSub}><Change pct={kpi.medianPpp.changePct} /></p>
              {asOf && <p className={styles.kpiBasis}>{shortDate(asOf.changeFrom)}~{shortDate(asOf.changeTo)} 기준 · 평균이 아닌 중위값</p>}
            </div>
            <div className={styles.kpiCard}>
              <p className={styles.kpiLabel}>최고 실거래가</p>
              <p className={styles.kpiValue}>{kpi.maxPrice ? formatPrice(kpi.maxPrice.value) : '—'}</p>
              <p className={styles.kpiSub}>
                {kpi.maxPrice ? (
                  <Link
                    to={`/complex-detail?name=${encodeURIComponent(kpi.maxPrice.complexName)}&district=${encodeURIComponent(kpi.maxPrice.district)}`}
                    className={styles.complexLink}
                  >
                    {kpi.maxPrice.complexName} · {kpi.maxPrice.neighborhood}
                  </Link>
                ) : '집계 중'}
              </p>
            </div>
            <div className={styles.kpiCard}>
              <p className={styles.kpiLabel}>거래가 가장 많은 구</p>
              <p className={styles.kpiValue}>{kpi.topDistrict ? shortName(kpi.topDistrict.district) : '—'}</p>
              <p className={styles.kpiSub}>
                {kpi.topDistrict
                  ? `${kpi.topDistrict.count.toLocaleString()}건 · 서울 거래의 ${(kpi.topDistrict.share * 100).toFixed(1)}%`
                  : '집계 중'}
              </p>
            </div>
          </>
        )}
      </section>

      {dashboard && dashboard.monthly.length > 0 && <MarketFlow monthly={dashboard.monthly} />}

      <div className={styles.topGrid}>
        <FavoriteDistricts favorites={favorites} rows={rows} />
        <HighlightsPanel />
      </div>

      <DistrictTable rows={rows} loading={isLoading && rows.length === 0} />

      <RecentTransactions districts={recentDistricts} />
    </div>
  );
}
