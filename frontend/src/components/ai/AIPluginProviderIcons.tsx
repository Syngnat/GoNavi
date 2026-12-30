import type { SVGProps } from 'react';

const iconProps = (size = 14): SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
});

export const BackChevronIcon = () => (
  <svg {...iconProps(13)}><path d="M15 18l-6-6 6-6" /></svg>
);

export const PlugGlyphIcon = () => (
  <svg {...iconProps(14)}><path d="M12 22v-5" /><path d="M9 8V2" /><path d="M15 8V2" /><path d="M18 8v4a6 6 0 0 1-12 0V8z" /></svg>
);

export const BoltGlyphIcon = () => (
  <svg {...iconProps(13)}><polygon points="13 2 4 14 12 14 11 22 20 10 12 10 13 2" /></svg>
);

export const ShieldGlyphIcon = () => (
  <svg {...iconProps(14)}><path d="M12 2l7 3v6c0 5-3.5 9-7 11-3.5-2-7-6-7-11V5l7-3z" /><path d="M9 12l2 2 4-4" /></svg>
);

export const ClockGlyphIcon = () => (
  <svg {...iconProps(12)}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
);

export const CopyGlyphIcon = () => (
  <svg {...iconProps(13)}><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
);

export const CheckGlyphIcon = () => (
  <svg {...iconProps(13)}><path d="M5 13l4 4L19 7" /></svg>
);

export const ExternalGlyphIcon = () => (
  <svg {...iconProps(12)}><path d="M14 3h7v7" /><path d="M10 14L21 3" /><path d="M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5" /></svg>
);

export const EyeGlyphIcon = () => (
  <svg {...iconProps(13)}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></svg>
);

export const EyeOffGlyphIcon = () => (
  <svg {...iconProps(13)}><path d="M3 3l18 18" /><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" /><path d="M9.9 5.1A10.8 10.8 0 0 1 12 5c6.5 0 10 7 10 7a18.2 18.2 0 0 1-3.2 3.9" /><path d="M6.1 6.1A18 18 0 0 0 2 12s3.5 7 10 7a10.4 10.4 0 0 0 4.2-.9" /></svg>
);

export const ReloadGlyphIcon = ({ spinning = false }: { spinning?: boolean }) => (
  <svg {...iconProps(12)} className={spinning ? 'gn-icon-spin' : undefined}>
    <path d="M21 12a9 9 0 1 1-2.6-6.4L21 8" />
    <path d="M21 3v5h-5" />
  </svg>
);
