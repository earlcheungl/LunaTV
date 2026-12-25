'use client';

/**
 * 轻量加载占位。
 *
 * 精简版不再请求外部壁纸、不渲染大量动画节点，避免低性能服务端/慢网络下
 * 加载占位本身成为负担，也避免 SSR 与客户端随机样式不一致导致的 hydration 问题。
 */
export function CinematicLoadingFallback() {
  return (
    <div
      className='min-h-screen flex items-center justify-center bg-gray-950'
      role='status'
      aria-label='加载中'
    >
      <div className='flex flex-col items-center gap-4'>
        <div className='h-10 w-10 rounded-full border-2 border-white/15 border-t-white animate-spin' />
        <p className='text-sm text-white/60'>加载中...</p>
      </div>
    </div>
  );
}
