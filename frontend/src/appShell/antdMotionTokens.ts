// antd 浮层依赖 motion 生命周期完成首帧对齐。WebKitGTK 在 motion:false
// 下不会触发 rc-trigger 的 onAlign，Dropdown/Popover 会一直停在初始的
// -1000vw/-1000vh。低配与减少动画保留 motion，并把时长压到 1ms（避免
// WebKit 对 0.001ms 亚毫秒时长截断为 0s 导致丢 animationend）。
export const resolveAntdMotionTokens = (reduceMotion: boolean) => ({
  motion: true,
  ...(reduceMotion ? {
    motionDurationFast: '1ms',
    motionDurationMid: '1ms',
    motionDurationSlow: '1ms',
  } : {}),
});
