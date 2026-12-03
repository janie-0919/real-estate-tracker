import { Suspense } from 'react';
import HomePage from '@/screens/Home/HomePage';

// 홈은 정적 페이지로 만들어 CDN에서 바로 내려보낸다.
// 대시보드 숫자는 브라우저에서 /api/dashboard 로 받아 채운다(스냅샷이라 빠르다).
// 이전에는 서버에서 매 요청마다 렌더링(force-dynamic)했는데, 배포 때마다 이 경로만
// 존재하지 않는 JS/CSS 파일(404)을 참조하는 문제가 반복되어 정적 방식으로 바꿨다.
export default function Home() {
  return (
    <Suspense>
      <HomePage />
    </Suspense>
  );
}
