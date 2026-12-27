import type { AppearanceMotionLevel } from '../types/appearanceMotion';

export interface AntdMotionTokenOverrides {
  motion: true;
  motionDurationFast: string;
  motionDurationMid: string;
  motionDurationSlow: string;
  motionEaseOut?: string;
  motionEaseInOut?: string;
}

const REDUCED_ANTD_MOTION_TOKENS: AntdMotionTokenOverrides = {
  motion: true,
  motionDurationFast: '1ms',
  motionDurationMid: '1ms',
  motionDurationSlow: '1ms',
};

const SNAPPY_ANTD_MOTION_TOKENS: AntdMotionTokenOverrides = {
  motion: true,
  motionDurationFast: '0.12s',
  motionDurationMid: '0.17s',
  motionDurationSlow: '0.22s',
  motionEaseOut: 'cubic-bezier(0.2, 0, 0, 1)',
  motionEaseInOut: 'cubic-bezier(0.22, 1, 0.36, 1)',
};

const FLUID_ANTD_MOTION_TOKENS: AntdMotionTokenOverrides = {
  motion: true,
  motionDurationFast: '0.2s',
  motionDurationMid: '0.28s',
  motionDurationSlow: '0.34s',
  motionEaseOut: 'cubic-bezier(0.22, 1, 0.36, 1)',
  motionEaseInOut: 'cubic-bezier(0.32, 0.72, 0, 1)',
};

// Keeps antd motion lifecycle enabled even in reduced mode (1ms) so WebKitGTK rc-trigger fires onAlign reliably.
export function resolveAntdMotionTokens(
  motionOrReduce: boolean | AppearanceMotionLevel,
): AntdMotionTokenOverrides {
  if (motionOrReduce === true || motionOrReduce === 'reduced') {
    return { ...REDUCED_ANTD_MOTION_TOKENS };
  }
  if (motionOrReduce === 'snappy') {
    return { ...SNAPPY_ANTD_MOTION_TOKENS };
  }
  return { ...FLUID_ANTD_MOTION_TOKENS };
}
