'use client';

/**
 * Play Page 数据查询的 TanStack Query Hooks
 */

import { useQuery, queryOptions } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { getDoubanDetails } from '@/lib/douban.client';

// ============================================================================
// 类型定义
// ============================================================================

export interface DoubanDetails {
  id: string;
  title: string;
  rating: number;
  year: string;
  directors: string[];
  actors: string[];
  genres: string[];
  summary: string;
  poster: string;
  [key: string]: any;
}

// ============================================================================
// Hook: 豆瓣详情查询
// ============================================================================

/**
 * Query options for Douban details
 */
const doubanDetailsOptions = (doubanId?: number | string) => queryOptions({
  queryKey: ['douban', 'details', doubanId],
  queryFn: async () => {
    if (!doubanId) throw new Error('Douban ID is required');
    const result = await getDoubanDetails(String(doubanId));
    if (result.code === 200 && result.data && result.data.title) {
      return result.data;
    }
    return null;
  },
  staleTime: 30 * 60 * 1000, // 30分钟 - 外部 API 数据变化很少
  gcTime: 60 * 60 * 1000, // 1小时
  retry: 2, // 失败重试 2 次
});

/**
 * 豆瓣详情查询 Hook
 */
export function useDoubanDetailsQuery(
  doubanId?: number | string,
  enabled?: boolean
): UseQueryResult<any, Error> {
  return useQuery({
    ...doubanDetailsOptions(doubanId),
    enabled: enabled !== undefined ? enabled : !!doubanId,
  });
}
