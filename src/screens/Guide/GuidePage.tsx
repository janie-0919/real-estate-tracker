'use client';
import { Link } from '@/compat/router';
import styles from './GuidePage.module.scss';

const FAQ: Array<{ q: string; a: string }> = [
  {
    q: '실거래가와 매물 호가는 어떻게 다른가요?',
    a: '실거래가는 실제 계약이 체결되어 국토교통부에 신고된 금액이고, 호가는 매도인이 희망하는 가격입니다. 이 사이트는 신고 완료된 실거래가만 다룹니다.',
  },
  {
    q: '최근 거래 건수가 적게 보이는 이유는 뭔가요?',
    a: '계약 후 최대 30일까지 신고할 수 있어서, 최근 계약일수록 아직 공개되지 않은 거래가 많습니다. 시간이 지나며 건수가 늘어나기 때문에, 전월 대비 변화율은 신고가 마무리된 구간끼리 비교해 계산합니다.',
  },
  {
    q: '평균 대신 1평당 중위가를 쓰는 이유는 뭔가요?',
    a: '평균은 대형 평형이나 한두 건의 고가 거래, 그달에 어떤 평형이 많이 팔렸는지에 크게 흔들립니다. 1평(3.3㎡)당 가격의 중위값은 면적 구성 차이와 극단값의 영향이 훨씬 작아 월별 비교에 적합합니다.',
  },
  {
    q: "'표본 적음'은 무슨 뜻인가요?",
    a: '전월 대비 변화율을 계산하는 두 구간 중 하나라도 거래가 30건 미만이면 값이 한두 건에 좌우되어 의미가 없다고 보고 수치를 보여주지 않습니다.',
  },
  {
    q: "'신고가'와 '하락' 표시는 어떤 기준인가요?",
    a: '최근 2주 매매 중 같은 단지·같은 면적의 과거 거래와 비교합니다. 최근 4개월 안의 같은 면적 최고가(과거 거래 3건 이상)를 넘으면 신고가, 직전 거래보다 5% 이상 싸게 팔렸으면 하락으로 표시합니다. 층·동·거래 조건 차이는 반영하지 못하므로 참고용입니다.',
  },
  {
    q: '계약이 취소된 거래도 통계에 포함되나요?',
    a: '아니요. 계약 해제로 신고된 건은 집계에서 제외합니다.',
  },
  {
    q: '서울 외 지역 데이터도 볼 수 있나요?',
    a: '현재는 서울 25개 구의 아파트 실거래만 제공합니다.',
  },
];

export default function GuidePage() {
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <Link to="/" className={styles.back}>← 대시보드</Link>
        <h1 className={styles.title}>데이터 기준 · FAQ</h1>
        <p className={styles.lead}>화면의 숫자가 어떻게 만들어지는지 정리했습니다.</p>
      </header>

      <section className={styles.panel} aria-labelledby="basis-title">
        <h2 id="basis-title" className={styles.h2}>데이터 기준</h2>
        <dl className={styles.list}>
          <div><dt>출처</dt><dd>국토교통부 아파트 실거래가 공개시스템</dd></div>
          <div><dt>기준 시점</dt><dd>등기일이 아닌 <strong>신고일</strong> 기준으로 공개된 거래</dd></div>
          <div><dt>집계 범위</dt><dd>서울 25개 구 · 아파트 매매 기준 통계 (전세·월세는 최근 거래 목록에서 확인)</dd></div>
          <div><dt>집계 제외</dt><dd>계약 해제(취소)로 신고된 거래</dd></div>
          <div><dt>가격 지표</dt><dd>1평(3.3㎡)당 가격의 중위값 (평균 아님)</dd></div>
          <div><dt>등락률</dt><dd>신고가 마무리된 한 달을 그 직전 한 달과 비교 (최근 30일은 신고 진행 중이라 제외)</dd></div>
          <div><dt>표본 기준</dt><dd>비교하는 두 구간 모두 30건 이상일 때만 등락률 표시</dd></div>
          <div><dt>갱신</dt><dd>공개 데이터를 정기적으로 수집해 집계합니다. 계약 후 공개까지 며칠의 지연이 있을 수 있습니다.</dd></div>
        </dl>
      </section>

      <section className={styles.panel} aria-labelledby="faq-title">
        <h2 id="faq-title" className={styles.h2}>자주 묻는 질문</h2>
        <div className={styles.faq}>
          {FAQ.map(item => (
            <details key={item.q} className={styles.faqItem}>
              <summary>{item.q}</summary>
              <p>{item.a}</p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}
