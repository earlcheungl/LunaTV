/* eslint-disable @typescript-eslint/no-explicit-any */
'use client';

import { useCallback, useRef, useState } from 'react';

/**
 * useDanmu Hook - 弹幕管理
 *
 * 精简版说明：外部弹幕上游 API（smonedanmu.vercel.app / caiji.cyou）在当前网络
 * 环境不可达，且已移除豆瓣反爬实现，因此不再请求外部弹幕数据，避免播放页反复超时
 * 和刷错误日志。弹幕插件与本地状态的接口保持不变，后续如需恢复外部弹幕只需重新
 * 实现 loadExternalDanmu。
 */

// ==================== 类型定义 ====================

export interface UseDanmuOptions {
  videoTitle: string;
  videoYear: string;
  videoDoubanId: number;
  currentEpisodeIndex: number;
  currentSource: string;
  artPlayerRef: React.MutableRefObject<any>;
  manualOverride?: DanmuManualOverride | null;
}

/** 手动弹幕覆盖 */
export interface DanmuManualOverride {
  animeId: number;
  episodeId: number;
  animeTitle?: string;
  episodeTitle?: string;
}

/** 弹幕加载元数据 */
export interface DanmuLoadMeta {
  /** 数据来源 */
  source: 'init' | 'cache' | 'network' | 'network-retry' | 'empty' | 'error';
  /** 加载完成时间戳 */
  loadedAt: number | null;
  /** 弹幕数量 */
  count: number;
}

export interface UseDanmuReturn {
  // 状态
  externalDanmuEnabled: boolean;
  setExternalDanmuEnabled: (enabled: boolean) => void;
  danmuList: any[]; // 弹幕列表state（用于显示弹幕数量）
  loading: boolean; // 加载状态（state，便于UI响应）
  loadMeta: DanmuLoadMeta; // 加载元数据
  error: Error | null; // 错误状态

  // 方法
  loadExternalDanmu: (options?: {
    force?: boolean;
    manualOverride?: DanmuManualOverride | null;
  }) => Promise<{ count: number; data: any[] }>;
  handleDanmuOperationOptimized: (nextState: boolean) => void;

  // Refs（供外部访问）
  externalDanmuEnabledRef: React.MutableRefObject<boolean>;
  danmuLoadingRef: React.MutableRefObject<any>;
  lastDanmuLoadKeyRef: React.MutableRefObject<string>;
  danmuPluginStateRef: React.MutableRefObject<any>;
}

// ==================== useDanmu Hook ====================

export function useDanmu(options: UseDanmuOptions): UseDanmuReturn {
  const { artPlayerRef } = options;

  const [externalDanmuEnabled, setExternalDanmuEnabled] =
    useState<boolean>(false);
  const [danmuList] = useState<any[]>([]);
  const [loading] = useState(false);
  const [error] = useState<Error | null>(null);
  const [loadMeta] = useState<DanmuLoadMeta>({
    source: 'empty',
    loadedAt: null,
    count: 0,
  });

  const externalDanmuEnabledRef = useRef<boolean>(false);
  const danmuLoadingRef = useRef<any>(false);
  const lastDanmuLoadKeyRef = useRef<string>('');
  const danmuPluginStateRef = useRef<any>(null);

  // 不再请求外部弹幕 API，直接返回空结果
  const loadExternalDanmu = useCallback(
    async (_options?: {
      force?: boolean;
      manualOverride?: DanmuManualOverride | null;
    }): Promise<{ count: number; data: any[] }> => {
      return { count: 0, data: [] };
    },
    []
  );

  const handleDanmuOperationOptimized = useCallback(
    (nextState: boolean) => {
      externalDanmuEnabledRef.current = nextState;
      setExternalDanmuEnabled(nextState);

      const plugin = artPlayerRef.current?.plugins?.artplayerPluginDanmuku;
      if (plugin) {
        if (nextState) {
          plugin.show();
        } else {
          plugin.hide();
        }
      }
    },
    [artPlayerRef]
  );

  return {
    externalDanmuEnabled,
    setExternalDanmuEnabled,
    danmuList,
    loading,
    loadMeta,
    error,
    loadExternalDanmu,
    handleDanmuOperationOptimized,
    externalDanmuEnabledRef,
    danmuLoadingRef,
    lastDanmuLoadKeyRef,
    danmuPluginStateRef,
  };
}
