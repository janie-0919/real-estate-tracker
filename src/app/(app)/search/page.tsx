import { Suspense } from 'react';
import SearchPage from '@/screens/Search/SearchPage';

export default function Search() {
  return (
    <Suspense>
      <SearchPage />
    </Suspense>
  );
}
