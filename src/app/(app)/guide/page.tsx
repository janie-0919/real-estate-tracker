import type { Metadata } from 'next';
import GuidePage from '@/screens/Guide/GuidePage';

export const metadata: Metadata = {
  title: '데이터 기준 · FAQ',
  description: '서울 아파트 트래커의 데이터 출처, 1평당 중위가·등락률 계산 기준, 자주 묻는 질문.',
  alternates: { canonical: '/guide' },
};

export default function Guide() {
  return <GuidePage />;
}
