import { SearchResult } from '@/lib/types';

// 缓存状态类型
export type CachedPageStatus = 'ok' | 'timeout' | 'forbidden' | 'error';

// 缓存条目接口
export interface CachedPageEntry {
  expiresAt: number;
  status: CachedPageStatus;
  data: SearchResult[];
  pageCount?: number;
}

// 缓存配置
const SEARCH_CACHE_TTL_MS = 30 * 60 * 1000; // 30分钟
export const SEARCH_CACHE_NEGATIVE_TTL_MS = 10 * 60 * 1000; // 空结果/失败结果缓存10分钟
const CACHE_CLEANUP_INTERVAL_MS = 10 * 60 * 1000; // 10分钟清理一次
const MAX_CACHE_SIZE = 1000; // 最大缓存条目数量
const SEARCH_CACHE: Map<string, CachedPageEntry> = new Map();

let cleanupTimer: NodeJS.Timeout | null = null;
let lastCleanupTime = 0;

function makeSearchCacheKey(sourceKey: string, query: string, page: number): string {
  return `${sourceKey}::${query.trim()}::${page}`;
}

/**
 * 获取缓存的搜索页面数据。
 * 命中后删除再插入，让 Map 保持最近使用顺序。
 */
export function getCachedSearchPage(
  sourceKey: string,
  query: string,
  page: number
): CachedPageEntry | null {
  const key = makeSearchCacheKey(sourceKey, query, page);
  const entry = SEARCH_CACHE.get(key);
  if (!entry) return null;

  if (entry.expiresAt <= Date.now()) {
    SEARCH_CACHE.delete(key);
    return null;
  }

  SEARCH_CACHE.delete(key);
  SEARCH_CACHE.set(key, entry);
  return entry;
}

/**
 * 设置缓存的搜索页面数据。
 */
export function setCachedSearchPage(
  sourceKey: string,
  query: string,
  page: number,
  status: CachedPageStatus,
  data: SearchResult[],
  pageCount?: number,
  ttlMs: number = SEARCH_CACHE_TTL_MS
): void {
  ensureAutoCleanupStarted();

  const now = Date.now();
  if (now - lastCleanupTime > CACHE_CLEANUP_INTERVAL_MS) {
    performCacheCleanup();
  }

  const key = makeSearchCacheKey(sourceKey, query, page);
  SEARCH_CACHE.delete(key);
  SEARCH_CACHE.set(key, {
    expiresAt: now + ttlMs,
    status,
    data,
    pageCount,
  });
}

/**
 * 清空搜索缓存。
 */
export function clearSearchCache(): void {
  SEARCH_CACHE.clear();
}

function performCacheCleanup(): void {
  const now = Date.now();
  for (const [key, entry] of SEARCH_CACHE) {
    if (entry.expiresAt <= now) {
      SEARCH_CACHE.delete(key);
    }
  }

  while (SEARCH_CACHE.size > MAX_CACHE_SIZE) {
    const oldestKey = SEARCH_CACHE.keys().next().value;
    if (!oldestKey) break;
    SEARCH_CACHE.delete(oldestKey);
  }

  lastCleanupTime = now;
}

function ensureAutoCleanupStarted(): void {
  if (cleanupTimer) return;

  cleanupTimer = setInterval(() => {
    performCacheCleanup();
  }, CACHE_CLEANUP_INTERVAL_MS);

  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }
}
