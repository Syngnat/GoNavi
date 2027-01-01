import React from 'react';

type IconProps = {
    size?: number;
    className?: string;
};

const baseSvgProps = (size: number, className?: string): React.SVGProps<SVGSVGElement> => ({
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.4,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    className,
});

export const MoreHorizontalIcon: React.FC<IconProps> = ({ size = 14, className }) => (
    <svg {...baseSvgProps(size, className)} fill="currentColor" stroke="none">
        <circle cx="3.5" cy="8" r="1.25" />
        <circle cx="8" cy="8" r="1.25" />
        <circle cx="12.5" cy="8" r="1.25" />
    </svg>
);

export const PanelCollapseLeftIcon: React.FC<IconProps> = ({ size = 14, className }) => (
    <svg {...baseSvgProps(size, className)}>
        <rect x="2" y="2.5" width="12" height="11" rx="1.8" />
        <line x1="6" y1="2.5" x2="6" y2="13.5" />
        <polyline points="10.5 6 8.5 8 10.5 10" />
    </svg>
);

export const PanelExpandRightIcon: React.FC<IconProps> = ({ size = 14, className }) => (
    <svg {...baseSvgProps(size, className)}>
        <rect x="2" y="2.5" width="12" height="11" rx="1.8" />
        <line x1="6" y1="2.5" x2="6" y2="13.5" />
        <polyline points="8.5 6 10.5 8 8.5 10" />
    </svg>
);

export const SplitVerticalIcon: React.FC<IconProps> = ({ size = 14, className }) => (
    <svg {...baseSvgProps(size, className)}>
        <rect x="2" y="2.5" width="12" height="11" rx="1.6" />
        <line x1="2" y1="8" x2="14" y2="8" />
    </svg>
);

export const SplitHorizontalIcon: React.FC<IconProps> = ({ size = 14, className }) => (
    <svg {...baseSvgProps(size, className)}>
        <rect x="2" y="2.5" width="12" height="11" rx="1.6" />
        <line x1="7.5" y1="2.5" x2="7.5" y2="13.5" />
    </svg>
);

export const TableOnlyIcon: React.FC<IconProps> = ({ size = 14, className }) => (
    <svg {...baseSvgProps(size, className)}>
        <rect x="2" y="2.5" width="12" height="11" rx="1.6" />
        <line x1="2" y1="6" x2="14" y2="6" />
        <line x1="2" y1="9.75" x2="14" y2="9.75" />
    </svg>
);

export const PrefixFoldIcon: React.FC<IconProps> = ({ size = 13, className }) => (
    <svg {...baseSvgProps(size, className)}>
        <polyline points="5.5 5 3 8 5.5 11" />
        <polyline points="10.5 5 13 8 10.5 11" />
        <line x1="7.2" y1="8" x2="8.8" y2="8" />
    </svg>
);

export const FormatJsonIcon: React.FC<IconProps> = ({ size = 13, className }) => (
    <svg {...baseSvgProps(size, className)}>
        <path d="M5.5 3.5c-1.1 0-1.5.6-1.5 1.5v1.6c0 .7-.4 1.2-1 1.4.6.2 1 .7 1 1.4V11c0 .9.4 1.5 1.5 1.5" />
        <path d="M10.5 3.5c1.1 0 1.5.6 1.5 1.5v1.6c0 .7.4 1.2 1 1.4-.6.2-1 .7-1 1.4V11c0 .9-.4 1.5-1.5 1.5" />
    </svg>
);

export const SaveIcon: React.FC<IconProps> = ({ size = 13, className }) => (
    <svg {...baseSvgProps(size, className)}>
        <path d="M3 2.5h8l2 2v9a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5v-10a.5.5 0 0 1 .5-.5z" />
        <path d="M5.5 2.5v3.5h5V2.5" />
        <rect x="5" y="9" width="6" height="4.5" rx="0.5" />
    </svg>
);

export const PartialScanInfoIcon: React.FC<IconProps> = ({ size = 13, className }) => (
    <svg {...baseSvgProps(size, className)}>
        <circle cx="8" cy="8" r="5.75" />
        <line x1="8" y1="7.25" x2="8" y2="11" />
        <circle cx="8" cy="5" r="0.65" fill="currentColor" stroke="none" />
    </svg>
);
