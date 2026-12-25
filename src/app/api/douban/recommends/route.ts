/* eslint-disable @typescript-eslint/no-explicit-any,no-console */

import { NextRequest, NextResponse } from 'next/server';

import { parsePositiveInt } from '@/lib/concurrency';
import { getCacheTime } from '@/lib/config';
import { fetchDoubanData } from '@/lib/douban';
import { recordRequest } from '@/lib/performance-monitor';
import { DoubanResult } from '@/lib/types';

interface DoubanRecommendApiResponse {
  total: number;
  items: Array<{
    id: string;
    title: string;
    year: string;
    type: string;
    pic: {
      large: string;
      normal: string;
    };
    rating: {
      value: number;
    };
  }>;
}

export const runtime = 'nodejs';

// 服务端内存缓存：同一组参数的推荐结果短时间内不再请求豆瓣外网
const MAX_CACHE_ENTRIES = 200;
const CACHE_TTL_MS = parsePositiveInt(
  process.env.DOUBAN_RECOMMENDS_CACHE_MS,
  10 * 60 * 1000,
);
const recommendsCache = new Map<
  string,
  { data: DoubanResult; expires: number }
>();
const pendingRequests = new Map<string, Promise<DoubanResult>>();

function getFromCache(key: string): DoubanResult | null {
  const entry = recommendsCache.get(key);
  if (!entry) return null;
  if (entry.expires <= Date.now()) {
    recommendsCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCache(key: string, data: DoubanResult) {
  if (recommendsCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = recommendsCache.keys().next().value;
    if (oldestKey !== undefined) recommendsCache.delete(oldestKey);
  }
  recommendsCache.set(key, { data, expires: Date.now() + CACHE_TTL_MS });
}

function buildResponse(data: DoubanResult, cacheTime: number) {
  return NextResponse.json(data, {
    headers: {
      'Cache-Control': `public, max-age=${cacheTime}, s-maxage=${cacheTime}`,
      'CDN-Cache-Control': `public, s-maxage=${cacheTime}`,
      'Vercel-CDN-Cache-Control': `public, s-maxage=${cacheTime}`,
      'Netlify-Vary': 'query',
    },
  });
}

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const startMemory = process.memoryUsage().heapUsed;

  const { searchParams } = new URL(request.url);

  // 获取参数
  const kind = searchParams.get('kind');
  const pageLimit = parseInt(searchParams.get('limit') || '20');
  const pageStart = parseInt(searchParams.get('start') || '0');
  const category =
    searchParams.get('category') === 'all' ? '' : searchParams.get('category');
  const format =
    searchParams.get('format') === 'all' ? '' : searchParams.get('format');
  const region =
    searchParams.get('region') === 'all' ? '' : searchParams.get('region');
  const year =
    searchParams.get('year') === 'all' ? '' : searchParams.get('year');
  const platform =
    searchParams.get('platform') === 'all' ? '' : searchParams.get('platform');
  const sort = searchParams.get('sort') === 'T' ? '' : searchParams.get('sort');
  const label =
    searchParams.get('label') === 'all' ? '' : searchParams.get('label');

  if (!kind) {
    const errorResponse = { error: '缺少必要参数: kind' };
    const errorSize = Buffer.byteLength(JSON.stringify(errorResponse), 'utf8');

    recordRequest({
      timestamp: startTime,
      method: 'GET',
      path: '/api/douban/recommends',
      statusCode: 400,
      duration: Date.now() - startTime,
      memoryUsed: (process.memoryUsage().heapUsed - startMemory) / 1024 / 1024,
      dbQueries: 0,
      requestSize: 0,
      responseSize: errorSize,
    });

    return NextResponse.json(errorResponse, { status: 400 });
  }

  const selectedCategories = { 类型: category } as any;
  if (format) {
    selectedCategories['形式'] = format;
  }
  if (region) {
    selectedCategories['地区'] = region;
  }

  const tags = [] as Array<string>;
  if (category) {
    tags.push(category);
  }
  if (!category && format) {
    tags.push(format);
  }
  if (label) {
    tags.push(label);
  }
  if (region) {
    tags.push(region);
  }
  if (year) {
    tags.push(year);
  }
  if (platform) {
    tags.push(platform);
  }

  const baseUrl = `https://m.douban.com/rexxar/api/v2/${kind}/recommend`;
  const params = new URLSearchParams();
  params.append('refresh', '0');
  params.append('start', pageStart.toString());
  params.append('count', pageLimit.toString());
  params.append('selected_categories', JSON.stringify(selectedCategories));
  params.append('uncollect', 'false');
  params.append('score_range', '0,10');
  params.append('tags', tags.join(','));
  if (sort) {
    params.append('sort', sort);
  }

  const target = `${baseUrl}?${params.toString()}`;

  // 1) 命中进程内缓存直接返回
  const cached = getFromCache(target);
  if (cached) {
    return buildResponse(cached, await getCacheTime());
  }

  try {
    // 2) 同一 key 并发请求复用同一个 Promise，避免同时打爆豆瓣
    let pending = pendingRequests.get(target);
    if (!pending) {
      pending = (async () => {
        const doubanData =
          await fetchDoubanData<DoubanRecommendApiResponse>(target);
        const list = doubanData.items
          .filter(
            (item) =>
              (item.type == 'movie' || item.type == 'tv') &&
              item.id &&
              item.title,
          )
          .map((item) => ({
            id: item.id,
            title: item.title,
            poster: item.pic?.normal || item.pic?.large || '',
            rate: item.rating?.value ? item.rating.value.toFixed(1) : '',
            year: item.year,
          }));
        const result: DoubanResult = {
          code: 200,
          message: '获取成功',
          list,
        };
        setCache(target, result);
        return result;
      })().finally(() => {
        pendingRequests.delete(target);
      });
      pendingRequests.set(target, pending);
    }

    const response = await pending;
    const responseSize = Buffer.byteLength(JSON.stringify(response), 'utf8');

    recordRequest({
      timestamp: startTime,
      method: 'GET',
      path: '/api/douban/recommends',
      statusCode: 200,
      duration: Date.now() - startTime,
      memoryUsed: (process.memoryUsage().heapUsed - startMemory) / 1024 / 1024,
      dbQueries: 0,
      requestSize: 0,
      responseSize,
    });

    return buildResponse(response, await getCacheTime());
  } catch (error) {
    const errorResponse = {
      error: '获取豆瓣数据失败',
      details: (error as Error).message,
    };
    const errorSize = Buffer.byteLength(JSON.stringify(errorResponse), 'utf8');

    recordRequest({
      timestamp: startTime,
      method: 'GET',
      path: '/api/douban/recommends',
      statusCode: 500,
      duration: Date.now() - startTime,
      memoryUsed: (process.memoryUsage().heapUsed - startMemory) / 1024 / 1024,
      dbQueries: 0,
      requestSize: 0,
      responseSize: errorSize,
    });

    return NextResponse.json(errorResponse, { status: 500 });
  }
}
