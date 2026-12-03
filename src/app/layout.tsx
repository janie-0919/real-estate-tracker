import type { Metadata } from 'next';
import '@/styles/global.scss';
import Providers from './providers';

export const metadata: Metadata = {
  title: {
    default: '서울 아파트 트래커 — 실거래가 추적·비교·알림',
    template: '%s | 서울 아파트 트래커',
  },
  description:
    '서울 아파트 실거래가를 구·단지별로 추적하고 비교하세요. 국토부 실거래 기반 가격 변동, 급매 탐지, 맞춤 알림.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
