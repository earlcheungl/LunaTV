/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { db } from '@/lib/db';

export const runtime = 'nodejs';

// localstorage 模式的缓存只存在于浏览器端，服务端缓存接口直接返回空结果
const STORAGE_TYPE = process.env.NEXT_PUBLIC_STORAGE_TYPE || 'localstorage';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const key = searchParams.get('key');

    if (!key) {
      return NextResponse.json({ error: 'Key is required' }, { status: 400 });
    }

    if (STORAGE_TYPE === 'localstorage') {
      return NextResponse.json({ data: null });
    }

    const data = await db.getCache(key);
    return NextResponse.json({ data });
  } catch (error) {
    console.error('API 缓存读取失败:', error);
    return NextResponse.json({ data: null }, { status: 200 });
  }
}

export async function POST(request: NextRequest) {
  try {
    if (STORAGE_TYPE === 'localstorage') {
      return NextResponse.json({ success: true });
    }

    const body = await request.json();
    const { key, data, expireSeconds } = body || {};

    if (!key) {
      return NextResponse.json({ error: 'Key is required' }, { status: 400 });
    }

    await db.setCache(key, data, expireSeconds);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('API 缓存写入失败:', error);
    return NextResponse.json({ error: 'Failed to set cache' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    if (STORAGE_TYPE === 'localstorage') {
      return NextResponse.json({ success: true });
    }

    const { searchParams } = new URL(request.url);
    const key = searchParams.get('key');
    const prefix = searchParams.get('prefix');

    if (prefix) {
      await db.clearExpiredCache(prefix);
    } else if (key) {
      await db.deleteCache(key);
    } else {
      return NextResponse.json(
        { error: 'Key or prefix is required' },
        { status: 400 },
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('API 缓存删除失败:', error);
    return NextResponse.json(
      { error: 'Failed to delete cache' },
      { status: 500 },
    );
  }
}
