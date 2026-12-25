import { SearchResult } from '@/lib/types';

export type SearchStreamEvent =
  | { type: 'start'; totalSources: number; query: string; timestamp: number }
  | {
      type: 'source_result';
      source: string;
      sourceName: string;
      results: SearchResult[];
      timestamp: number;
    }
  | {
      type: 'source_error';
      source: string;
      sourceName: string;
      error: string;
      timestamp: number;
    }
  | {
      type: 'complete';
      totalResults: number;
      completedSources: number;
      timestamp: number;
    };

/**
 * 读取 /api/search/ws 的 SSE 流，逐条产出搜索事件。
 * 调用方可以通过 signal 中止请求（例如页面卸载时）。
 */
export async function* streamSearchResults(
  query: string,
  options?: { signal?: AbortSignal }
): AsyncGenerator<SearchStreamEvent> {
  const response = await fetch(
    `/api/search/ws?q=${encodeURIComponent(query)}`,
    {
      signal: options?.signal,
      cache: 'no-store',
      headers: { Accept: 'text/event-stream' },
    }
  );

  if (!response.ok || !response.body) {
    throw new Error(`搜索请求失败: HTTP ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      let boundaryIndex = buffer.indexOf('\n\n');
      while (boundaryIndex !== -1) {
        const block = buffer.slice(0, boundaryIndex);
        buffer = buffer.slice(boundaryIndex + 2);

        for (const line of block.split('\n')) {
          if (!line.startsWith('data:')) continue;
          try {
            const event = JSON.parse(line.slice(5).trim()) as SearchStreamEvent;
            yield event;
          } catch {
            // 忽略不完整或格式异常的事件，继续读取后续结果
          }
        }

        boundaryIndex = buffer.indexOf('\n\n');
      }
    }
  } finally {
    reader.releaseLock();
  }
}
