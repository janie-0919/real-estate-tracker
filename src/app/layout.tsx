import type { Metadata } from 'next';
import '@/styles/global.scss';
import Providers from './providers';

const SITE_URL = 'https://real-estate-tracker-nine.vercel.app';
const TITLE = '서울 아파트 트래커 — 실거래가 추적·비교·알림';
const DESCRIPTION =
  '서울 아파트 실거래가를 구·단지별로 추적하고 비교하세요. 국토부 실거래 기반 가격 변동, 급매 탐지, 맞춤 알림.';

export const metadata: Metadata = {
  // og:image 같은 상대 경로를 절대 URL로 바꿀 때 쓰는 기준 주소
  metadataBase: new URL(SITE_URL),
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    locale: 'ko_KR',
    siteName: '서울 아파트 트래커',
    url: SITE_URL,
    title: TITLE,
    description: DESCRIPTION,
    images: [{ url: `${SITE_URL}/og.png`, width: 1200, height: 630, alt: '서울 아파트 트래커' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
    images: [`${SITE_URL}/og.png`],
  },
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
