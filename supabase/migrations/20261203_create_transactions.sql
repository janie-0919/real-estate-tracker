-- 실거래 데이터를 DB에 적재해 단지명 검색과 대시보드를 DB만으로 처리하기 위한 테이블.
-- 공공 API(data.go.kr)는 시군구코드+계약월 단위로만 조회되므로, 수집 작업이 이 테이블을 채운다.
-- service role 키로만 읽고 쓴다 (RLS 활성화 + 정책 없음 = anon/authenticated 접근 불가).

create extension if not exists pg_trgm;

create table if not exists transactions (
  id            text primary key,              -- 기존 Transaction.id 규칙 (중복 upsert 방지)
  deal_type     text not null check (deal_type in ('sale', 'lease', 'monthly')),
  complex_name  text not null,
  district      text not null,                 -- 예: '서울 강남구'
  district_code text not null,                 -- 시군구코드 5자리
  neighborhood  text not null default '',      -- 읍면동
  price         integer not null,              -- 매매가 또는 보증금 (만원)
  monthly_rent  integer,
  area          numeric(7,2) not null,         -- 전용면적 (㎡)
  floor         integer,
  build_year    integer,
  deal_date     date not null,
  created_at    timestamptz not null default now()
);

-- 단지명 부분 검색 (ILIKE '%래미안%') 용
create index if not exists transactions_complex_name_trgm
  on transactions using gin (complex_name gin_trgm_ops);
-- 구 필터 + 최신순
create index if not exists transactions_district_date
  on transactions (district_code, deal_date desc);
-- 최신 거래 목록
create index if not exists transactions_deal_date
  on transactions (deal_date desc);

-- 수집 진행 상태: 구×월×유형 단위로 어디까지 받았는지 기록 (쿼터 안에서 이어받기 위함)
create table if not exists ingest_progress (
  district_code text not null,
  year_month    text not null,                 -- 'YYYYMM'
  deal_type     text not null check (deal_type in ('sale', 'lease')),
  row_count     integer not null default 0,
  fetched_at    timestamptz not null default now(),
  primary key (district_code, year_month, deal_type)
);

alter table transactions enable row level security;
alter table ingest_progress enable row level security;
