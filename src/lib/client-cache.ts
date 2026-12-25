/* eslint-disable no-console */

/**
 * 客户端缓存工具。
 *
 * - localstorage 模式：缓存只存在浏览器本地（由调用方写入 localStorage），
 *   不再请求服务端 /api/cache，避免无意义的 404/401 与额外请求。
 * - 数据库模式（kvrocks/redis/sqlite/upstash）：读写服务端缓存，
 *   服务端异常时静默降级，不阻塞页面加载。
 */

function isServerCacheEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  const runtimeWindow = window as Window & {
    RUNTIME_CONFIG?: { STORAGE_TYPE?: string; storageType?: string };
  };
  const type =
    runtimeWindow.RUNTIME_CONFIG?.STORAGE_TYPE ||
    runtimeWindow.RUNTIME_CONFIG?.storageType ||
    'localstorage';
  return type !== 'localstorage';
}

export class ClientCache {
  static async get(key: string): Promise<any | null> {
    if (!isServerCacheEnabled()) {
      return null;
    }
    try {
      const response = await fetch(`/api/cache?key=${encodeURIComponent(key)}`);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      const result = await response.json();
      return result.data ?? null;
    } catch (error) {
      console.warn('获取缓存失败，已降级:', error);
      return null;
    }
  }

  static async set(
    key: string,
    data: any,
    expireSeconds?: number
  ): Promise<void> {
    if (!isServerCacheEnabled()) {
      return;
    }
    try {
      const response = await fetch('/api/cache', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ key, data, expireSeconds }),
      });
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
    } catch (error) {
      console.warn('设置缓存失败，已降级:', error);
    }
  }

  static async delete(key: string): Promise<void> {
    if (!isServerCacheEnabled()) {
      return;
    }
    try {
      const response = await fetch(`/api/cache?key=${encodeURIComponent(key)}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
    } catch (error) {
      console.warn('删除缓存失败，已降级:', error);
    }
  }

  static async clearExpired(prefix?: string): Promise<void> {
    if (!isServerCacheEnabled()) {
      return;
    }
    try {
      const url = prefix
        ? `/api/cache?prefix=${encodeURIComponent(prefix)}`
        : '/api/cache';
      const response = await fetch(url, { method: 'DELETE' });
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
    } catch (error) {
      console.warn('清理缓存失败，已降级:', error);
    }
  }
}
