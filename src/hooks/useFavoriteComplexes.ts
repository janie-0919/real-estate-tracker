import { useCallback, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';

export interface FavoriteComplex {
  name: string;
  district: string;
  addedAt: string;
}

const STORAGE_KEY = 'favorite_complexes';

/**
 * 단지 즐겨찾기는 로그인한 사용자만 쓴다 (비로그인은 항상 빈 목록).
 * 예전 버전이 브라우저(localStorage)에 남긴 항목은 더 이상 쓰지 않으므로 지운다.
 */
export function useFavoriteComplexes() {
  const { user, isLoading: authLoading } = useAuth();
  const queryClient = useQueryClient();

  // ── 로그인: Supabase DB ─────────────────────────────────────
  const { data: dbFavs = [], isLoading: dbLoading } = useQuery({
    queryKey: ['favorites', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
          .from('favorites')
          .select('*')
          .order('added_at', { ascending: false });
      if (error) throw error;
      return (data ?? []).map(row => ({
        name: row.complex_name as string,
        district: row.district as string,
        addedAt: row.added_at as string,
      }));
    },
    enabled: !!user,
    staleTime: 1000 * 60 * 5,
  });

  // 예전에 비로그인 상태로 저장된 로컬 즐겨찾기를 정리한다 (계정으로 옮기지 않는다)
  useEffect(() => {
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
  }, []);

  // 실제 사용할 favorites (로그인 여부에 따라 분기)
  const favorites = user ? dbFavs : [];

  // ── toggle ──────────────────────────────────────────────────
  const toggleMutation = useMutation({
    mutationFn: async ({ name, district }: { name: string; district: string }) => {
      if (!user) return;
      const exists = dbFavs.some(f => f.name === name && f.district === district);
      if (exists) {
        await supabase.from('favorites')
            .delete()
            .eq('user_id', user.id)
            .eq('complex_name', name)
            .eq('district', district);
      } else {
        await supabase.from('favorites')
            .insert({ user_id: user.id, complex_name: name, district });
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['favorites', user?.id] }),
  });

  const toggle = useCallback((name: string, district: string) => {
    if (!user) return; // 비로그인은 저장하지 않는다 (호출하는 쪽에서 로그인으로 안내)
    toggleMutation.mutate({ name, district });
  }, [user, toggleMutation]);

  // ── isFavorite ──────────────────────────────────────────────
  const isFavorite = useCallback((name: string, district: string) =>
          favorites.some(f => f.name === name && f.district === district),
      [favorites],
  );

  // ── remove ──────────────────────────────────────────────────
  const removeMutation = useMutation({
    mutationFn: async ({ name, district }: { name: string; district: string }) => {
      if (!user) return;
      await supabase.from('favorites')
          .delete()
          .eq('user_id', user.id)
          .eq('complex_name', name)
          .eq('district', district);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['favorites', user?.id] }),
  });

  const remove = useCallback((name: string, district: string) => {
    if (!user) return;
    removeMutation.mutate({ name, district });
  }, [user, removeMutation]);

  // ── clear ───────────────────────────────────────────────────
  const clearMutation = useMutation({
    mutationFn: async () => {
      if (!user) return;
      await supabase.from('favorites')
          .delete()
          .eq('user_id', user.id);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['favorites', user?.id] }),
  });

  const clear = useCallback(() => {
    if (!user) return;
    clearMutation.mutate();
  }, [user, clearMutation]);

  // 인증 확인 중이거나 로그인 사용자의 DB 목록을 받는 중이면 로딩 (빈 상태 깜빡임 방지)
  const isLoading = authLoading || (!!user && dbLoading);

  return { favorites, toggle, isFavorite, remove, clear, isLoading, isLoggedIn: !!user };
}