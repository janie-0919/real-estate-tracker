/**
 * 백엔드 API 클라이언트
 * 개발 시: Vite proxy (/api → http://localhost:3001) → VITE_API_BASE_URL 미설정
 * 프로덕션: VITE_API_BASE_URL 환경변수에 서버 URL 설정
 */

// NEXT_PUBLIC_API_BASE_URL 미설정 시 '/api' 로 fallback
const BASE = (process.env.NEXT_PUBLIC_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '/api';

class ApiError extends Error {
  constructor(
      public status: number,
      message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// 서버 컴포넌트(SSR)에서는 window가 없으므로 배포 환경의 origin을 직접 구성
function getServerOrigin(): string {
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return `http://localhost:${process.env.PORT ?? 3000}`;
}

async function request<T>(path: string, params?: Record<string, string | number | undefined>): Promise<T> {
  // BASE가 절대 URL이면 그대로, 상대 경로면 현재 origin(브라우저) 또는 배포 origin(서버) 기준으로 생성
  const base = BASE.startsWith('http')
    ? BASE
    : `${typeof window !== 'undefined' ? window.location.origin : getServerOrigin()}${BASE}`;
  const url = new URL(`${base}${path}`);

  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    }
  }

  // 서버 렌더링 중에는 Next 데이터 캐시를 쓰지 않는다. 오래된 응답이 SSR 결과에 박히는 것을 막는다.
  // (브라우저에서는 백엔드가 내려주는 Cache-Control 을 그대로 따른다)
  const res = await fetch(url.toString(), typeof window === 'undefined' ? { cache: 'no-store' } : undefined);
  const json = await res.json();

  if (!res.ok || !json.success) {
    throw new ApiError(res.status, json.error ?? '서버 오류가 발생했습니다.');
  }

  return json.data as T;
}

// ── 타입 정의 ────────────────────────────────────────────────────

export interface RealTransaction {
  id: string;
  complexName: string;
  district: string;
  neighborhood: string;
  districtCode: string;
  dealType: 'sale' | 'lease' | 'monthly';
  price: number;
  monthlyRent?: number;
  area: number;
  floor: number;
  buildYear: number;
  dealDate: string;
  isCancelled: boolean;
}

export interface ComplexStat {
  complexName: string;
  neighborhood: string;
  avgPrice: number;
  minPrice: number;
  maxPrice: number;
  transactionCount: number;
  recentTransactions: RealTransaction[];
}

export interface PriceTrend {
  yearMonth: string;
  avgPrice: number;
  count: number;
}

export interface DeviationResult {
  actualAvgPrice: number;
  deviationPct: number;
  label: string;
  recentTransactions: RealTransaction[];
}

export interface DistrictSummary {
  district: string;
  count: number;
  avgPrice: number;
  maxPrice: number;
  minPrice: number;
}

// ── R-ONE 부동산통계정보 타입 ──────────────────────────────────

/** 통계표 목록 항목 */
export interface RebTableRow {
  STATBL_ID: string;   // 통계표 ID (fetchPriceIndex에 사용)
  STATBL_NM: string;   // 통계표명
  STTS_CYCLE: string;  // 주기 (MM: 월, WK: 주, YY: 연)
  ORG_ID: string;
  ORG_NM: string;
}

/** 가격지수 원본 데이터 행 */
export interface RebDataRow {
  STATBL_ID: string;
  ITM_ID: string;
  ITM_NM: string;             // 지역명 (예: 전국, 서울, 강남구)
  WRTTIME_IDTFR_ID: string;   // 기준 시점 (예: 202301)
  DTA_VAL: string;            // 지수값
  UNIT_NM?: string;
}

/** 월간 가격지수 시계열 포인트 (차트용) */
export interface PriceIndexPoint {
  period: string;   // 기준 연월 (예: '202301')
  region: string;   // 지역명
  value: number;    // 지수값
}

/** R-ONE 시세 월별 데이터 포인트 */
export interface RebMarketPoint {
  period: string;
  value: number;
}

/** R-ONE 지역별 시세 통계 */
export interface RebMarketStat {
  statblId: string;
  statblNm: string;    // 통계표명 (예: "아파트 매매가격지수")
  region: string;      // 지역명 (예: "강남구")
  unit: string;        // 단위 (예: "2021=100", "만원/㎡")
  dataPoints: RebMarketPoint[];
  latestPeriod: string;
  latestValue: number;
  prevPeriod: string | null;
  prevValue: number | null;
  changeRate: number | null;  // 전월 대비 변동률(%)
}

// ── 대시보드 통합 응답 타입 ───────────────────────────────────────

export interface MonthlyPoint {
  /** YYYY-MM */
  ym: string;
  count: number;
  /** 1평당 중위가(만원). 표본이 너무 적으면 null */
  medianPpp: number | null;
  /** 신고가 아직 마무리되지 않은 달 (건수가 실제보다 적다) */
  partial: boolean;
}

export interface DistrictSummaryRow extends DistrictSummary {
  /** 최근 30일 1평당 중위가(만원) */
  medianPpp: number | null;
  /** 신고 마무리 구간 기준 전월 대비 1평당 중위가 변동률(%). 표본 부족 시 null */
  changePct: number | null;
  /** 비교 구간 거래가 적어 changePct 를 계산하지 않았다 */
  lowSample: boolean;
  monthly: MonthlyPoint[];
}

export interface DashboardData {
  asOf: {
    latestDealDate: string | null;
    lastFetchedAt: string | null;
    from: string;
    to: string;
    changeFrom: string;
    changeTo: string;
  };
  kpi: {
    /** changePct 는 changeFrom~changeTo 구간(changeCount건)을 직전 30일과 비교한 값 */
    count: { value: number; changePct: number | null; changeCount: number };
    medianPpp: { value: number | null; changePct: number | null };
    maxPrice: { value: number; complexName: string; district: string; neighborhood: string } | null;
    topDistrict: { district: string; count: number; share: number } | null;
  };
  /** 서울 전체 월별 추이 (오래된 달 → 최근 달) */
  monthly: MonthlyPoint[];
  /** 서울 25개 구 요약 (최근 30일 신고분) */
  districtSummary: DistrictSummaryRow[];
  empty: boolean;
}

/** 주목할 거래: 최근 신고가 갱신 / 직전 거래 대비 큰 폭 하락 */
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
  changePct: number;
}

/** 구 단위 최근 실거래 + 같은 단지·면적의 직전 거래가 */
export interface RecentTransaction extends RealTransaction {
  prevPrice: number | null;
  prevDate: string | null;
}

export interface SearchResult {
  complexName: string;
  district: string;
  neighborhood: string;
  saleCount: number;
  minSale: number;
  maxSale: number;
  latestDate: string;
  recent: Array<{
    id: string; deal_type: 'sale' | 'lease' | 'monthly'; price: number;
    monthly_rent: number | null; area: number; floor: number | null; deal_date: string;
  }>;
}

// ── API 함수 ──────────────────────────────────────────────────────

/** 아파트 실거래가 목록 */
export const api = {
  /** 실거래가 조회 */
  getTransactions(params: {
    district?: string;
    districtCode?: string;
    yearMonth?: string;
    dealType?: 'sale' | 'lease' | 'all';
    complex?: string;
    area?: number;
  }) {
    return request<RealTransaction[]>('/transactions', params as Record<string, string>);
  },

  /** 단지별 실거래 통계 */
  getComplexStats(params: {
    district?: string;
    districtCode?: string;
    months?: number;
    minCount?: number;
  }) {
    return request<ComplexStat[]>('/transactions/complex-stats', params as Record<string, string>);
  },

  /** 월별 평균가 추이 */
  getPriceTrend(params: {
    district?: string;
    districtCode?: string;
    months?: number;
  }) {
    return request<PriceTrend[]>('/transactions/price-trend', params as Record<string, string>);
  },

  /** 특정 매물 괴리율 계산 */
  getDeviation(params: {
    district?: string;
    districtCode?: string;
    complex?: string;
    area: number;
    listingPrice: number;
  }) {
    return request<DeviationResult>('/listings/deviation', params as unknown as Record<string, string>);
  },

  /** 지역별 요약 통계 (sido 미지정 시 서울) */
  getDistrictSummary(params?: { sido?: string }) {
    return request<DistrictSummary[]>('/listings/district-summary', params as Record<string, string>);
  },

  /** 전국 실거래 요약 통계 */
  getNationalStats() {
    return request<{
      totalCount: number;
      avgPrice: number;
      maxPrice: number;
      topDistrict: { district: string; count: number } | null;
    }>('/transactions/national-stats');
  },

  /** 최고가 단지 TOP N (sido 필터 지원) */
  getTopComplexes(params?: { months?: number; limit?: number; sido?: string }) {
    return request<(ComplexStat & { district: string })[]>(
        '/transactions/top-complexes',
        params as unknown as Record<string, string>,
    );
  },

  // ── R-ONE 부동산통계정보 API ───────────────────────────────────

  /**
   * 통계표 목록 조회
   * STATBL_ID를 모를 때 여기서 확인합니다.
   */
  getPriceIndexTables() {
    return request<RebTableRow[]>('/price-index/tables');
  },

  /**
   * 가격지수 원본 데이터 조회
   *
   * @param statblId  통계표 ID (getPriceIndexTables()로 확인)
   * @param cycle     데이터 주기: 'MM'(월·기본값) | 'WK'(주) | 'YY'(연)
   * @param fromPeriod 조회 시작 시점: 월=YYYYMM, 주=YYYYWW, 연=YYYY
   */
  getPriceIndex(params: {
    statblId: string;
    cycle?: 'MM' | 'WK' | 'YY';
    fromPeriod?: string;
    pageSize?: number;
  }) {
    return request<RebDataRow[]>('/price-index', params as unknown as Record<string, string>);
  },

  /**
   * 월간 가격지수 시계열 (차트용)
   *
   * @param statblId   통계표 ID
   * @param fromPeriod 조회 시작 연월 (예: '202501')
   * @param regions    지역 필터 (예: '전국,서울,강남구') — 생략 시 전체
   *
   * @example
   * // 서울 아파트 매매가격지수 2025년 1월부터
   * api.getMonthlyPriceIndex({
   *   statblId: 'A_2024_00240',
   *   fromPeriod: '202501',
   *   regions: '전국,서울',
   * });
   */
  getMonthlyPriceIndex(params: {
    statblId: string;
    fromPeriod: string;
    regions?: string;
  }) {
    return request<PriceIndexPoint[]>('/price-index/monthly', params as Record<string, string>);
  },

  // ── R-ONE 시세 현황 API ────────────────────────────────────────

  /**
   * 지역별 아파트 가격 시계열 (R-ONE 통계 기반)
   *
   * @param region   지역명 (예: '강남구', '서울')
   * @param dealType 거래유형 (기본 'all')
   * @param months   조회 개월 수 (기본 6)
   */
  getRebMarket(params: {
    region: string;
    dealType?: 'sale' | 'lease' | 'all';
    months?: number;
  }) {
    return request<RebMarketStat[]>('/reb/market', params as unknown as Record<string, string>);
  },

  /**
   * 서울 전 구 최신 가격 지수 개요
   */
  getRebMarketOverview(params?: { months?: number }) {
    return request<{ district: string; stats: RebMarketStat[] }[]>(
        '/reb/market/overview',
        params as unknown as Record<string, string>,
    );
  },

  // ── 대시보드 통합 API ──────────────────────────────────────────

  /**
   * 대시보드 전용 통합 엔드포인트
   * 서울 구별 요약 / 최고가 단지 TOP4 / 전국 통계 / 강남·마포·용산 최근 실거래를
   * 단 1번의 요청으로 반환합니다.
   */
  getDashboard() {
    return request<DashboardData>('/dashboard');
  },

  /** 여러 단지의 최근 매매/전월세 1건씩 (즐겨찾기용, 요청 1회) */
  getLatestByComplexes(items: Array<{ district: string; name: string }>) {
    return request<Record<string, { sale: RealTransaction | null; lease: RealTransaction | null }>>(
      '/transactions/latest',
      { items: JSON.stringify(items) },
    );
  },

  /** 주목할 거래 (신고가·급락) */
  getHighlights() {
    return request<Highlight[]>('/dashboard/highlights');
  },

  /** 실거래 목록 (필터·정렬·페이지는 서버에서 처리) */
  getTransactionList(params: {
    district?: string; deal?: string; q?: string;
    pmin?: number; pmax?: number; amin?: number; amax?: number; fmin?: number; fmax?: number;
    sort?: string; dir?: string; page?: number; size?: number;
  }) {
    return request<{ items: RealTransaction[]; total: number; page: number; size: number }>(
      '/transactions/list',
      params as Record<string, string | number | undefined>,
    );
  },

  /** 거래 id 목록의 직전 거래가 (같은 단지·면적·유형) */
  getPrevTrades(ids: string[]) {
    return request<Record<string, { prevPrice: number | null; prevDate: string | null }>>(
      '/transactions/prev',
      { ids: JSON.stringify(ids) },
    );
  },

  /** 구 단위 최근 실거래 (직전 거래가 포함) */
  getRecentByDistrict(params: { district: string; dealType: 'sale' | 'lease' | 'monthly'; limit?: number }) {
    return request<RecentTransaction[]>('/transactions/recent', params);
  },

  /** 단지명 검색 (DB 조회 — 구 선택 불필요, district는 선택 필터) */
  search(params: { q: string; district?: string }) {
    return request<SearchResult[]>('/search', params);
  },
};