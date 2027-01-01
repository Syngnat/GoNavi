import React, { Suspense } from 'react';
import type { RenderAppSettingsCenterModalInput } from './renderAppSettingsCenterModal';

const LazySettingsCenterModal = React.lazy(async () => {
  const module = await import('./renderAppSettingsCenterModal');
  return {
    default: (props: RenderAppSettingsCenterModalInput) => module.renderAppSettingsCenterModal(props),
  };
});

// 设置中心只在用户打开时才需要侧栏树、搜索索引和各设置面板的渲染器。
export const renderAppSettingsCenterModalLazy = (props: RenderAppSettingsCenterModalInput) => (
  <Suspense fallback={null}>
    <LazySettingsCenterModal {...props} />
  </Suspense>
);
