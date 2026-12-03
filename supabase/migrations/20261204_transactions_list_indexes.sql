-- 실거래 목록(/api/transactions/list)과 직전 거래 조회(/prev)를 빠르게 하기 위한 인덱스.
-- 22만 건 이상이라 정렬·필터 조합에 따라 순차 스캔으로 떨어지면 수 초가 걸린다.

-- 유형별 최신순 (목록 기본: deal=sale 등 + 계약일 내림차순)
create index if not exists transactions_type_date
  on transactions (deal_type, deal_date desc);

-- 구 선택 + 유형 + 최신순
create index if not exists transactions_district_type_date
  on transactions (district_code, deal_type, deal_date desc);

-- 직전 거래 조회: 같은 구·단지·유형에서 날짜 역순
create index if not exists transactions_prev_lookup
  on transactions (district_code, complex_name, deal_type, deal_date desc);

-- 가격/면적/층 정렬
create index if not exists transactions_price on transactions (price desc);
create index if not exists transactions_area on transactions (area desc);
