'use client';
import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { useSearchParams, Link } from '@/compat/router';
import type { FilterState } from '@/types';
import { api, type RealTransaction } from '@/services/api';
import { formatPrice, formatDealType } from '@/utils/format';
import { useRebMarket } from '@/hooks/useTransactions';
import { SEOUL_DISTRICT_GROUPS } from '@/data/districts';
import RebMarketSection from '@/components/listings/RebMarketSection';
import TransactionCard from '@/components/listings/TransactionCard';
import ListingFilter from '@/components/listings/ListingFilter';
import EmptyState from '@/components/ui/EmptyState';
import Badge from '@/components/ui/Badge';
import { SkeletonCard, Skeleton } from '@/components/ui/Skeleton';
import styles from './ListingsPage.module.scss';

const PAGE_SIZE = 20;
const MOBILE_BREAKPOINT = 768;
const SQM_PER_PYEONG = 3.3058;

// ── URL 파라미터 ↔ 필터 상태 ─────────────────────────────────────
// 새로고침·뒤로가기·링크 공유에서도 필터가 유지되도록 URL을 단일 진실 공급원으로 쓴다.
//   district=서울 강남구,서울 마포구  deal=sale|lease|monthly  pmin/pmax(가격) amin/amax(면적) fmin/fmax(층)
//   sort=price dir=asc  page=2  q=래미안
const NUM_KEYS = [
  ['priceMin', 'pmin'], ['priceMax', 'pmax'],
  ['areaMin', 'amin'], ['areaMax', 'amax'],
  ['floorMin', 'fmin'], ['floorMax', 'fmax'],
] as const;
const DEAL_TYPES = ['sale', 'lease', 'monthly'] as const;
type SortField = 'dealDate' | 'price' | 'area' | 'floor';
const SORT_FIELDS: SortField[] = ['dealDate', 'price', 'area', 'floor'];

const DEFAULT_FILTER: FilterState = { dealType: 'all', districts: [] };

function readNum(params: URLSearchParams, key: string): number | undefined {
  const raw = params.get(key);
  if (raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

/** 표 안에서는 '만원' 대신 '만'으로 통일 */
const won = (manwon: number) => formatPrice(manwon).replace(/만원$/, '만');

function priceText(t: RealTransaction): string {
  if (t.dealType === 'monthly' && t.monthlyRent) return `${won(t.price)} / ${t.monthlyRent.toLocaleString()}만`;
  return won(t.price);
}

function pricePerPyeong(t: RealTransaction): string {
  if (t.dealType !== 'sale' || !t.area) return '—';
  return won(Math.round(t.price / (t.area / SQM_PER_PYEONG)));
}

function daysAgo(dateStr: string): string {
  const days = Math.floor((Date.now() - new Date(dateStr).getTime()) / 86400000);
  if (days <= 0) return '오늘';
  if (days < 7) return `${days}일 전`;
  if (days < 30) return `${Math.floor(days / 7)}주 전`;
  return `${Math.floor(days / 30)}개월 전`;
}

type PrevInfo = { prevPrice: number | null; prevDate: string | null };

function PrevDiff({ t, prev, loading }: { t: RealTransaction; prev?: PrevInfo; loading: boolean }) {
  if (!prev) return <span className={styles.muted}>{loading ? '…' : '—'}</span>;
  if (prev.prevPrice === null) return <span className={styles.muted}>—</span>;
  const diff = t.price - prev.prevPrice;
  if (diff === 0) return <span className={styles.muted}>보합</span>;
  return (
    <span className={diff > 0 ? styles.up : styles.down}>
      <span aria-hidden>{diff > 0 ? '▲' : '▼'}</span> {won(Math.abs(diff))}
    </span>
  );
}

interface PaginationProps {
  currentPage: number;
  totalPages: number;
  onChange: (page: number) => void;
}

function Pagination({ currentPage, totalPages, onChange }: PaginationProps) {
  if (totalPages <= 1) return null;

  const pages: (number | 'ellipsis')[] = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) pages.push(i);
  } else {
    pages.push(1);
    if (currentPage > 3) pages.push('ellipsis');
    for (let i = Math.max(2, currentPage - 1); i <= Math.min(totalPages - 1, currentPage + 1); i++) {
      pages.push(i);
    }
    if (currentPage < totalPages - 2) pages.push('ellipsis');
    pages.push(totalPages);
  }

  return (
    <div className={styles.pagination}>
      <button className={styles.pageBtn} onClick={() => onChange(currentPage - 1)} disabled={currentPage === 1} aria-label="이전 페이지">←</button>
      {pages.map((p, i) =>
        p === 'ellipsis' ? (
          <span key={`e${i}`} className={styles.pageEllipsis}>…</span>
        ) : (
          <button
            key={p}
            className={`${styles.pageBtn} ${p === currentPage ? styles.pageBtnActive : ''}`}
            onClick={() => onChange(p as number)}
            aria-current={p === currentPage ? 'page' : undefined}
          >
            {p}
          </button>
        ),
      )}
      <button className={styles.pageBtn} onClick={() => onChange(currentPage + 1)} disabled={currentPage === totalPages} aria-label="다음 페이지">→</button>
    </div>
  );
}

export default function ListingsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlQuery = searchParams.get('q') ?? '';
  const paramsKey = searchParams.toString();

  // ── 필터/정렬/페이지: 모두 URL에서 파생 ──
  const filter = useMemo<FilterState>(() => {
    const p = new URLSearchParams(paramsKey);
    const deal = p.get('deal');
    const next: FilterState = {
      ...DEFAULT_FILTER,
      dealType: (DEAL_TYPES as readonly string[]).includes(deal ?? '') ? (deal as FilterState['dealType']) : 'all',
      districts: p.get('district') ? p.get('district')!.split(',').filter(Boolean) : [],
    };
    for (const [field, key] of NUM_KEYS) {
      const v = readNum(p, key);
      if (v !== undefined) next[field] = v;
    }
    return next;
  }, [paramsKey]);

  const sortParam = searchParams.get('sort') as SortField | null;
  const sortField: SortField = sortParam && SORT_FIELDS.includes(sortParam) ? sortParam : 'dealDate';
  const sortDir: 'asc' | 'desc' = searchParams.get('dir') === 'asc' ? 'asc' : 'desc';
  const requestedPage = Math.max(1, Math.floor(readNum(searchParams, 'page') ?? 1));

  /** 현재 URL 파라미터를 수정해 이동. 기본은 히스토리에 추가(push), 스크롤 유지 */
  const updateParams = useCallback(
    (mutate: (p: URLSearchParams) => void, opts?: { replace?: boolean; keepPage?: boolean }) => {
      setSearchParams(prev => {
        mutate(prev);
        if (!opts?.keepPage) prev.delete('page');
        return prev;
      }, { replace: opts?.replace, scroll: false });
    },
    [setSearchParams],
  );

  const [searchInput, setSearchInput] = useState(urlQuery);
  const [viewMode, setViewMode] = useState<'card' | 'table'>(
    () => (typeof window !== 'undefined' && window.innerWidth < MOBILE_BREAKPOINT ? 'card' : 'table'),
  );

  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    const handler = (e: MediaQueryListEvent) => setViewMode(e.matches ? 'card' : 'table');
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  // 뒤로가기/링크 이동으로 q 가 바뀌면 입력창도 맞춘다
  useEffect(() => {
    setSearchInput(urlQuery);
  }, [urlQuery]);

  // 입력 중에는 입력창만 바꾸고, URL 에는 잠시 뒤 replace 로 반영 (키 입력마다 히스토리가 쌓이지 않게)
  const searchTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(searchTimer.current), []);

  // ── 서버에서 한 페이지만 조회 ──
  const queryParams = {
    district: filter.districts.length ? filter.districts.join(',') : undefined,
    deal: filter.dealType === 'all' ? undefined : filter.dealType,
    q: urlQuery || undefined,
    pmin: filter.priceMin, pmax: filter.priceMax,
    amin: filter.areaMin, amax: filter.areaMax,
    fmin: filter.floorMin, fmax: filter.floorMax,
    sort: sortField, dir: sortDir, page: requestedPage, size: PAGE_SIZE,
  };
  const { data, isLoading, isError, isFetching } = useQuery({
    queryKey: ['tx-list', queryParams],
    queryFn: () => api.getTransactionList(queryParams),
    placeholderData: keepPreviousData, // 페이지·정렬을 바꿀 때 표가 깜빡이지 않게 이전 결과를 유지
    staleTime: 1000 * 60,
    refetchOnWindowFocus: false,
  });

  const items = data?.items ?? [];

  // 직전 거래 대비는 목록을 먼저 그린 뒤 따로 받아 채운다
  const itemIds = items.map(t => t.id);
  const { data: prevMap, isLoading: prevLoading } = useQuery({
    queryKey: ['tx-prev', itemIds],
    queryFn: () => api.getPrevTrades(itemIds),
    enabled: itemIds.length > 0,
    staleTime: 1000 * 60 * 5,
    refetchOnWindowFocus: false,
  });
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.min(requestedPage, totalPages);

  // 구를 하나만 골랐을 때만 한국부동산원 시세 섹션을 보여준다
  const selectedDistrict = filter.districts.length === 1 ? filter.districts[0] : undefined;
  const guName = selectedDistrict?.replace(/^[가-힣]+ /, '');
  const { data: rebStats, isLoading: rebLoading, isError: rebError } = useRebMarket({
    region: guName, months: 6, enabled: !!guName,
  });

  const handleFilterChange = useCallback((f: FilterState) => {
    updateParams(p => {
      if (f.dealType === 'all') p.delete('deal'); else p.set('deal', f.dealType);
      for (const [field, key] of NUM_KEYS) {
        const v = f[field];
        if (v === undefined || Number.isNaN(v)) p.delete(key); else p.set(key, String(v));
      }
    });
  }, [updateParams]);

  const handleReset = useCallback(() => {
    updateParams(p => {
      p.delete('deal');
      for (const [, key] of NUM_KEYS) p.delete(key);
    });
  }, [updateParams]);

  const toggleDistrict = useCallback((name: string) => {
    updateParams(p => {
      const cur = p.get('district') ? p.get('district')!.split(',').filter(Boolean) : [];
      const next = cur.includes(name) ? cur.filter(d => d !== name) : [...cur, name];
      if (next.length) p.set('district', next.join(',')); else p.delete('district');
    });
  }, [updateParams]);

  const clearDistricts = useCallback(() => {
    updateParams(p => p.delete('district'));
  }, [updateParams]);

  const handleSort = useCallback((field: SortField) => {
    updateParams(p => {
      const sameField = field === sortField;
      const dir = sameField ? (sortDir === 'desc' ? 'asc' : 'desc') : 'desc';
      if (field === 'dealDate' && dir === 'desc') { p.delete('sort'); p.delete('dir'); }
      else { p.set('sort', field); p.set('dir', dir); }
    });
  }, [updateParams, sortField, sortDir]);

  const handleSearchChange = useCallback((value: string) => {
    setSearchInput(value);
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      updateParams(p => { if (value.trim()) p.set('q', value.trim()); else p.delete('q'); }, { replace: true });
    }, 400);
  }, [updateParams]);

  const handlePageChange = useCallback((page: number) => {
    updateParams(p => { if (page > 1) p.set('page', String(page)); else p.delete('page'); }, { keepPage: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [updateParams]);

  const th = (field: SortField, label: string, align: 'num' | 'left' = 'num') => (
    <th className={styles[align]} aria-sort={sortField === field ? (sortDir === 'desc' ? 'descending' : 'ascending') : 'none'}>
      <button className={styles.sortBtn} onClick={() => handleSort(field)}>
        {label}
        <span aria-hidden className={styles.sortMark}>{sortField === field ? (sortDir === 'desc' ? '↓' : '↑') : ''}</span>
      </button>
    </th>
  );

  const subtitle = filter.districts.length === 0
    ? '서울 25개 구'
    : filter.districts.length <= 3
      ? filter.districts.map(d => d.replace('서울 ', '')).join(' · ')
      : `${filter.districts.length}개 구 선택`;

  return (
    <div className={styles.page}>
      <header className={styles.pageHead}>
        <h1 className={styles.title}>서울 실거래 목록</h1>
        <p className={styles.metaLine}>
          {subtitle} · 국토교통부 신고 실거래 · 총 <strong>{total.toLocaleString()}</strong>건
          {isFetching && !isLoading && <span className={styles.updating}> 불러오는 중…</span>}
        </p>
      </header>

      <section className={styles.filterPanel} aria-label="검색 및 필터">
        <div className={styles.searchBar}>
          <svg className={styles.searchIcon} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <circle cx="11" cy="11" r="8" />
            <path d="M21 21l-4.35-4.35" />
          </svg>
          <input
            className={styles.searchInput}
            type="search"
            placeholder="단지명, 법정동으로 검색 (예: 에코자이, 상암동)"
            value={searchInput}
            onChange={e => handleSearchChange(e.target.value)}
            aria-label="단지명 또는 법정동 검색"
          />
        </div>

        <div className={styles.districtRow}>
          <span className={styles.rowLabel}>지역</span>
          <div className={styles.chips}>
            <button
              className={`${styles.chip} ${filter.districts.length === 0 ? styles.chipActive : ''}`}
              onClick={clearDistricts}
            >
              서울 전체
            </button>
            {SEOUL_DISTRICT_GROUPS.flatMap(g => g.districts).map(name => (
              <button
                key={name}
                className={`${styles.chip} ${filter.districts.includes(name) ? styles.chipActive : ''}`}
                onClick={() => toggleDistrict(name)}
                aria-pressed={filter.districts.includes(name)}
              >
                {name.replace('서울 ', '')}
              </button>
            ))}
          </div>
        </div>

        <ListingFilter filter={filter} onChange={handleFilterChange} onReset={handleReset} />
      </section>

      <div className={styles.viewToggleRow}>
        <div className={styles.viewToggle}>
          <button
            className={`${styles.viewBtn} ${viewMode === 'table' ? styles.viewActive : ''}`}
            onClick={() => setViewMode('table')}
          >
            표
          </button>
          <button
            className={`${styles.viewBtn} ${viewMode === 'card' ? styles.viewActive : ''}`}
            onClick={() => setViewMode('card')}
          >
            카드
          </button>
        </div>
      </div>

      {isLoading ? (
        viewMode === 'card' ? (
          <div className={styles.cardGrid}>
            {Array.from({ length: 8 }).map((_, i) => <SkeletonCard key={i} />)}
          </div>
        ) : (
          <div className={styles.panel}>
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className={styles.skelRow}><Skeleton height={20} /></div>
            ))}
          </div>
        )
      ) : isError ? (
        <EmptyState
          icon={
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          }
          title="데이터를 불러올 수 없습니다"
          description="잠시 후 다시 시도해 주세요."
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
            </svg>
          }
          title="조건에 맞는 거래 내역이 없습니다"
          description="검색어나 필터 조건을 변경해 보세요."
        />
      ) : viewMode === 'card' ? (
        <div className={styles.cardGrid}>
          {items.map(t => <TransactionCard key={t.id} transaction={t} />)}
        </div>
      ) : (
        <div className={styles.panel}>
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th className={styles.left}>단지</th>
                  <th className={styles.left}>유형</th>
                  {th('area', '전용면적')}
                  {th('floor', '층')}
                  {th('price', '거래가')}
                  <th className={styles.num}>1평당</th>
                  <th className={styles.num}>직전 거래 대비</th>
                  {th('dealDate', '계약일')}
                </tr>
              </thead>
              <tbody>
                {items.map(t => (
                  <tr key={t.id}>
                    <td className={styles.left}>
                      <Link
                        className={styles.complexLink}
                        to={`/complex-detail?name=${encodeURIComponent(t.complexName)}&district=${encodeURIComponent(t.district)}`}
                      >
                        {t.complexName}
                      </Link>
                      <span className={styles.sub}>
                        {t.district.replace('서울 ', '')} {t.neighborhood}{t.buildYear ? ` · ${t.buildYear}년` : ''}
                      </span>
                    </td>
                    <td className={styles.left}>
                      <Badge
                        variant={t.dealType === 'sale' ? 'primary' : t.dealType === 'lease' ? 'success' : 'warning'}
                        size="sm"
                      >
                        {formatDealType(t.dealType)}
                      </Badge>
                    </td>
                    <td className={styles.num}>{t.area.toFixed(1)}㎡</td>
                    <td className={styles.num}>{t.floor}층</td>
                    <td className={`${styles.num} ${styles.strong}`}>{priceText(t)}</td>
                    <td className={styles.num}>{pricePerPyeong(t)}</td>
                    <td className={styles.num}><PrevDiff t={t} prev={prevMap?.[t.id]} loading={prevLoading} /></td>
                    <td className={styles.num}>
                      {t.dealDate.slice(2).replace(/-/g, '.')}
                      <span className={styles.sub}>{daysAgo(t.dealDate)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {items.length > 0 && (
        <div className={styles.paginationRow}>
          <span className={styles.pageInfo}>
            {((currentPage - 1) * PAGE_SIZE + 1).toLocaleString()}–{Math.min(currentPage * PAGE_SIZE, total).toLocaleString()} / {total.toLocaleString()}건
          </span>
          <Pagination currentPage={currentPage} totalPages={totalPages} onChange={handlePageChange} />
          <span className={styles.pageInfo}>{currentPage} / {totalPages} 페이지</span>
        </div>
      )}

      {selectedDistrict && (
        <RebMarketSection
          district={selectedDistrict}
          stats={rebStats ?? []}
          isLoading={rebLoading}
          isError={rebError}
        />
      )}
    </div>
  );
}
