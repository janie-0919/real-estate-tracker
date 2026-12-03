-- 실거래 목록 검색(q)은 단지명 OR 법정동 부분 일치(ILIKE '%...%')다.
-- 단지명에는 trigram 인덱스가 있지만 법정동에는 없어서, OR 조건 때문에 22만 건을 순차 스캔했다.
create index if not exists transactions_neighborhood_trgm
  on transactions using gin (neighborhood gin_trgm_ops);
