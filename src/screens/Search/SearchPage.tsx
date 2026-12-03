'use client';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from '@/compat/router';
import { api } from '@/services/api';
import { formatPrice, formatDate } from '@/utils/format';
import EmptyState from '@/components/ui/EmptyState';
import styles from './SearchPage.module.scss';

export default function SearchPage() {
  const [params] = useSearchParams();
  const q = params.get('q')?.trim() ?? '';
  const district = params.get('district') ?? undefined;

  const { data, isLoading, error } = useQuery({
    queryKey: ['search', q, district],
    queryFn: () => api.search({ q, district }),
    enabled: q.length >= 2,
    staleTime: 1000 * 60 * 5,
  });

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>
        &lsquo;{q}&rsquo; 검색 결과{district ? ` · ${district}` : ''}
      </h1>

      {q.length < 2 && <EmptyState title="검색어를 2자 이상 입력하세요" />}
      {isLoading && <p className={styles.muted}>검색 중…</p>}
      {error && <EmptyState title="검색에 실패했습니다" description={(error as Error).message} />}
      {data && data.length === 0 && (
        <EmptyState
          title="일치하는 단지가 없습니다"
          description="아직 수집되지 않은 지역이거나 단지명이 다를 수 있습니다."
        />
      )}

      <ul className={styles.list}>
        {data?.map(r => (
          <li key={`${r.complexName}|${r.district}|${r.neighborhood}`} className={styles.item}>
            <Link
              to={`/complex-detail?name=${encodeURIComponent(r.complexName)}&district=${encodeURIComponent(r.district)}`}
              className={styles.itemLink}
            >
              <div className={styles.itemHead}>
                <strong>{r.complexName}</strong>
                <span className={styles.muted}>{r.district} {r.neighborhood}</span>
              </div>
              {r.saleCount > 0 && (
                <div className={styles.price}>
                  매매 {formatPrice(r.minSale)}
                  {r.maxSale !== r.minSale && ` ~ ${formatPrice(r.maxSale)}`}
                  <span className={styles.muted}> · {r.saleCount}건</span>
                </div>
              )}
              <div className={styles.muted}>최근 거래 {formatDate(r.latestDate)}</div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
