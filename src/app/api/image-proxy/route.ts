import { NextResponse } from 'next/server';

import { parsePositiveInt } from '@/lib/concurrency';
import { validateProxyTargetUrl } from '@/lib/proxy-security';
import { DEFAULT_USER_AGENT } from '@/lib/user-agent';
import * as https from 'https';

export const runtime = 'nodejs';

// 进程内海报缓存：低性能服务器上避免同一张图片反复回源
const IMAGE_CACHE_TTL_MS = 10 * 60 * 1000;
const IMAGE_CACHE_MAX_BYTES =
  parsePositiveInt(process.env.IMAGE_PROXY_CACHE_MB, 32) * 1024 * 1024;
const IMAGE_CACHE_MAX_ITEM_BYTES =
  parsePositiveInt(process.env.IMAGE_PROXY_CACHE_MAX_ITEM_KB, 2048) * 1024;
const imageCache = new Map<
  string,
  { body: Uint8Array; contentType: string; expires: number }
>();
let imageCacheBytes = 0;

function getCachedImage(url: string) {
  const entry = imageCache.get(url);
  if (!entry) return null;
  if (entry.expires <= Date.now()) {
    imageCache.delete(url);
    imageCacheBytes -= entry.body.byteLength;
    return null;
  }
  // 简单的 LRU：命中后移到末尾
  imageCache.delete(url);
  imageCache.set(url, entry);
  return entry;
}

function setCachedImage(url: string, body: Uint8Array, contentType: string) {
  if (IMAGE_CACHE_MAX_BYTES <= 0 || body.byteLength > IMAGE_CACHE_MAX_ITEM_BYTES) {
    return;
  }
  const existing = imageCache.get(url);
  if (existing) {
    imageCacheBytes -= existing.body.byteLength;
    imageCache.delete(url);
  }
  while (
    imageCache.size > 0 &&
    imageCacheBytes + body.byteLength > IMAGE_CACHE_MAX_BYTES
  ) {
    const oldest = imageCache.keys().next().value;
    if (oldest === undefined) break;
    const oldEntry = imageCache.get(oldest);
    if (oldEntry) imageCacheBytes -= oldEntry.body.byteLength;
    imageCache.delete(oldest);
  }
  imageCache.set(url, {
    body,
    contentType,
    expires: Date.now() + IMAGE_CACHE_TTL_MS,
  });
  imageCacheBytes += body.byteLength;
}

function buildImageHeaders(contentType: string | null, cacheStatus: string) {
  const headers = new Headers();
  if (contentType) {
    headers.set('Content-Type', contentType);
  }
  headers.set(
    'Cache-Control',
    'public, max-age=604800, stale-while-revalidate=86400'
  );
  headers.set('CDN-Cache-Control', 'public, s-maxage=604800');
  headers.set('Vercel-CDN-Cache-Control', 'public, s-maxage=604800');
  headers.set('Netlify-Vary', 'query');
  headers.set('X-Image-Cache', cacheStatus);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
  return headers;
}

// https agent with rejectUnauthorized: false for expired-cert image CDNs
const insecureHttpsAgent = new https.Agent({ rejectUnauthorized: false });

async function fetchWithInsecureHttps(imageUrl: string, fetchHeaders: HeadersInit): Promise<Response> {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(imageUrl);
    const options = {
      hostname: urlObj.hostname,
      path: urlObj.pathname + urlObj.search,
      method: 'GET',
      agent: insecureHttpsAgent,
      headers: fetchHeaders as Record<string, string>,
    };
    const req = https.request(options, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        resolve(new Response(body, {
          status: res.statusCode ?? 200,
          headers: res.headers as Record<string, string>,
        }));
      });
    });
    req.on('error', reject);
    req.end();
  });
}

// 图片代理接口 - 解决防盗链和 Mixed Content 问题
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const imageUrl = searchParams.get('url');

  if (!imageUrl) {
    return NextResponse.json({ error: 'Missing image URL' }, { status: 400 });
  }

  // SSRF 防护：验证目标 URL
  try {
    await validateProxyTargetUrl(imageUrl);
  } catch (error) {
    console.error('[Image Proxy] SSRF validation failed:', error);
    return NextResponse.json(
      { error: 'Invalid or blocked URL' },
      { status: 403 }
    );
  }

  // 命中进程内缓存直接返回
  const cached = getCachedImage(imageUrl);
  if (cached) {
    return new Response(cached.body as unknown as BodyInit, {
      status: 200,
      headers: buildImageHeaders(cached.contentType, 'HIT'),
    });
  }

  // 创建 AbortController 用于超时控制
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000); // 15秒超时

  try {
    // 动态设置 Referer 和 Origin（根据图片源域名）
    const imageUrlObj = new URL(imageUrl);
    const sourceOrigin = `${imageUrlObj.protocol}//${imageUrlObj.host}`;

    // 构建请求头
    const fetchHeaders: HeadersInit = {
      'Referer': sourceOrigin + '/',
      'Origin': sourceOrigin,
      'User-Agent': DEFAULT_USER_AGENT,
      'Accept': 'image/avif,image/webp,image/jxl,image/apng,image/svg+xml,image/*,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Accept-Encoding': 'gzip, deflate, br',
      'Connection': 'keep-alive',
    };

    let imageResponse: Response;
    try {
      imageResponse = await fetch(imageUrl, {
        signal: controller.signal,
        headers: fetchHeaders,
      });
    } catch (fetchError: any) {
      // SSL cert error (e.g. expired cert) - retry with rejectUnauthorized: false
      if (imageUrl.startsWith('https://') && (fetchError.code === 'CERT_HAS_EXPIRED' || fetchError.cause?.code === 'CERT_HAS_EXPIRED' || fetchError.message?.includes('certificate'))) {
        imageResponse = await fetchWithInsecureHttps(imageUrl, fetchHeaders);
      } else {
        throw fetchError;
      }
    }

    clearTimeout(timeoutId);

    if (!imageResponse.ok) {
      const errorResponse = NextResponse.json(
        {
          error: 'Failed to fetch image',
          status: imageResponse.status,
          statusText: imageResponse.statusText
        },
        { status: imageResponse.status }
      );
      // 错误响应不缓存，避免缓存失效的图片链接
      errorResponse.headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
      return errorResponse;
    }

    const contentType = imageResponse.headers.get('content-type') || null;

    if (!imageResponse.body) {
      return NextResponse.json(
        { error: 'Image response has no body' },
        { status: 500 }
      );
    }

    const contentLength = Number(
      imageResponse.headers.get('content-length') || 0
    );
    const isImage = contentType?.startsWith('image/');

    // 小图片读取到内存缓存；大图或未知长度仍按流式返回，避免占用过多内存
    if (isImage && contentLength > 0 && contentLength <= IMAGE_CACHE_MAX_ITEM_BYTES) {
      const buffer = new Uint8Array(await imageResponse.arrayBuffer());
      setCachedImage(imageUrl, buffer, contentType as string);
      const headers = buildImageHeaders(contentType, 'MISS');
      headers.set('Content-Length', String(buffer.byteLength));
      return new Response(buffer as unknown as BodyInit, { status: 200, headers });
    }

    // 创建响应头
    const headers = buildImageHeaders(contentType, 'BYPASS');
    if (contentLength > 0) {
      headers.set('Content-Length', String(contentLength));
    }

    // 直接返回图片流
    return new Response(imageResponse.body, {
      status: 200,
      headers,
    });
  } catch (error: any) {
    clearTimeout(timeoutId);

    // 错误类型判断
    if (error.name === 'AbortError') {
      return NextResponse.json(
        { error: 'Image fetch timeout (15s)' },
        { status: 504 }
      );
    }

    console.error('[Image Proxy] Error fetching image:', error.message);
    return NextResponse.json(
      { error: 'Error fetching image', details: error.message },
      { status: 500 }
    );
  }
}

// 处理 CORS 预检请求
export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    }
  });
}
