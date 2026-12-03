/**
 * 대시보드 집계 스냅샷
 *
 * 12개월 추이까지 계산하려면 수만 건을 읽어야 해서 요청마다 계산하면 10초 넘게 걸린다.
 * 그래서 수집 직후(cron)에 계산해 Supabase `dashboard_cache` 에 저장해 두고,
 * 사용자 요청은 저장된 결과만 읽는다.
 */
import { supabaseAdmin, DASHBOARD_CACHE_TABLE } from './supabaseAdmin.js';
import { computeDashboardFromDb, type DashboardData } from './dashboardFromDb.js';

export const SNAPSHOT_KEY = 'dashboard:db:v3';

export async function loadSnapshot(): Promise<{ data: DashboardData; updatedAt: string } | null> {
  if (!supabaseAdmin) return null;
  const { data, error } = await supabaseAdmin
    .from(DASHBOARD_CACHE_TABLE)
    .select('data, updated_at')
    .eq('key', SNAPSHOT_KEY)
    .maybeSingle();
  if (error || !data) return null;
  return { data: data.data as DashboardData, updatedAt: data.updated_at as string };
}

export async function saveSnapshot(data: DashboardData): Promise<void> {
  if (!supabaseAdmin) return;
  const { error } = await supabaseAdmin
    .from(DASHBOARD_CACHE_TABLE)
    .upsert({ key: SNAPSHOT_KEY, data, updated_at: new Date().toISOString() });
  if (error) throw new Error(`스냅샷 저장 실패: ${error.message}`);
}

/** 계산해서 저장한다. 데이터가 비어 있으면 기존 스냅샷을 덮어쓰지 않는다. */
export async function refreshSnapshot(): Promise<DashboardData> {
  const data = await computeDashboardFromDb();
  if (!data.empty) await saveSnapshot(data);
  return data;
}
