import React from 'react';

export interface AdminIconProps {
  size?: number;
  className?: string;
}

const baseProps = (size: number, className?: string): React.SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  className,
});

/* ── Admin Brand Crest & Shell Controls ── */

export function BrandCrestIcon({ size = 20, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M12 3 5 6.5v5.2c0 4.6 3 8.1 7 9.3 4-1.2 7-4.7 7-9.3V6.5L12 3Z" />
      <path d="M12 7.5v8" />
      <path d="M9.2 10.5h5.6" />
    </svg>
  );
}

export function ChevronLeftIcon({ size = 14, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)} strokeWidth={2.2}>
      <path d="m14.5 6-6 6 6 6" />
    </svg>
  );
}

export function ChevronRightIcon({ size = 14, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)} strokeWidth={2.2}>
      <path d="m9.5 6 6 6-6 6" />
    </svg>
  );
}

export function SignOutIcon({ size = 16, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}

export function MenuHamburgerIcon({ size = 18, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)} strokeWidth={2}>
      <line x1="4" y1="6.5" x2="20" y2="6.5" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="17.5" x2="20" y2="17.5" />
    </svg>
  );
}

export function SearchGlassIcon({ size = 15, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)} strokeWidth={2}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.8-3.8" />
    </svg>
  );
}

export function BellNotifIcon({ size = 17, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

/* ── Admin Sidebar Module Icons ── */

export function OverviewIcon({ size = 18, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="3" y="3" width="7.5" height="7.5" rx="1.6" />
      <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.6" />
      <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.6" />
      <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.6" />
    </svg>
  );
}

export function DeceasedIcon({ size = 18, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M14 2.5H6.5A2 2 0 0 0 4.5 4.5v15a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8L14 2.5Z" />
      <polyline points="14 2.5 14 8 19.5 8" />
      <line x1="8.5" y1="12.5" x2="15.5" y2="12.5" />
      <line x1="8.5" y1="16.2" x2="13.5" y2="16.2" />
    </svg>
  );
}

export function InquiriesIcon({ size = 18, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="2.5" y="4.5" width="19" height="15" rx="2.2" />
      <path d="m3.5 6.5 8.5 6.2 8.5-6.2" />
    </svg>
  );
}

/**
 * Hero Grave Map icon: folded cemetery floorplan + elevated location pin.
 */
export function GraveMapIcon({ size = 18, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M3 7.5 8.5 5l6 2.5 6.5-2.5v11.5L14.5 19l-6-2.5L3 19V7.5Z" />
      <line x1="8.5" y1="5" x2="8.5" y2="16.5" />
      <line x1="14.5" y1="7.5" x2="14.5" y2="19" />
      <circle cx="11.5" cy="11.2" r="2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function SmsIcon({ size = 18, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />
      <line x1="8.5" y1="11.5" x2="8.51" y2="11.5" strokeWidth={2.4} />
      <line x1="12" y1="11.5" x2="12.01" y2="11.5" strokeWidth={2.4} />
      <line x1="15.5" y1="11.5" x2="15.51" y2="11.5" strokeWidth={2.4} />
    </svg>
  );
}

export function AnnouncementsIcon({ size = 18, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="m3 11 14-5v12L3 13v-2Z" />
      <path d="M17 8.5a3.5 3.5 0 0 1 0 7" />
      <path d="M6.5 13.8 8 19a1.5 1.5 0 0 0 2.9-.7l-.9-3.5" />
    </svg>
  );
}

export function PaymentsIcon({ size = 18, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="2.5" y="5" width="19" height="14" rx="2.2" />
      <line x1="2.5" y1="9.5" x2="21.5" y2="9.5" />
      <line x1="6.5" y1="14.5" x2="10.5" y2="14.5" />
      <circle cx="17" cy="14.5" r="1.4" />
    </svg>
  );
}

export function FeedbackIcon({ size = 18, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10Z" />
      <path d="m12 6.8 1.05 2.15 2.35.35-1.7 1.65.4 2.35L12 12.2l-2.1 1.1.4-2.35-1.7-1.65 2.35-.35L12 6.8Z" />
    </svg>
  );
}

export function ArchiveIcon({ size = 18, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="2.5" y="3.5" width="19" height="5" rx="1.3" />
      <path d="M4.5 8.5v10a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-10" />
      <line x1="9.5" y1="13" x2="14.5" y2="13" />
    </svg>
  );
}

export function SettingsIcon({ size = 18, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  );
}

/* ── Grave Mapping Summary & Action Icons ── */

export function MapPlotsGridIcon({ size = 19, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="3" y="3" width="7" height="7" rx="1.4" />
      <rect x="14" y="3" width="7" height="7" rx="1.4" />
      <rect x="3" y="14" width="7" height="7" rx="1.4" />
      <rect x="14" y="14" width="7" height="7" rx="1.4" />
    </svg>
  );
}

export function PlotOccupiedIcon({ size = 19, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M7 20V9a5 5 0 0 1 10 0v11" />
      <line x1="4" y1="20" x2="20" y2="20" />
      <path d="M12 8.5v5" />
      <path d="M9.8 10.8h4.4" />
    </svg>
  );
}

export function PlotAvailableIcon({ size = 19, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="4" y="4" width="16" height="16" rx="3" strokeDasharray="3.5 2.5" />
      <path d="m9 12.2 2 2 4.2-4.4" />
    </svg>
  );
}

export function MapPlusIcon({ size = 16, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)} strokeWidth={2}>
      <path d="M3 6.5 8 4.5l5 2 5-2v6" />
      <path d="M13 18.5 8 16.5 3 18.5v-12" />
      <line x1="8" y1="4.5" x2="8" y2="16.5" />
      <path d="M18 14v6M15 17h6" />
    </svg>
  );
}

export function HistoryClockIcon({ size = 17, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

/* ── Payment KPI Icons ── */

export function ReceiptIcon({ size = 18, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M5 3h14v18l-2.5-1.6L14 21l-2-1.6L10 21l-2.5-1.6L5 21V3Z" />
      <line x1="8.5" y1="8" x2="15.5" y2="8" />
      <line x1="8.5" y1="12" x2="15.5" y2="12" />
      <line x1="8.5" y1="16" x2="12.5" y2="16" />
    </svg>
  );
}

export function CoinStackIcon({ size = 18, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <ellipse cx="12" cy="6.5" rx="7" ry="2.8" />
      <path d="M5 6.5v5c0 1.55 3.13 2.8 7 2.8s7-1.25 7-2.8v-5" />
      <path d="M5 11.5v5c0 1.55 3.13 2.8 7 2.8s7-1.25 7-2.8v-5" />
    </svg>
  );
}

export function CalendarCheckIcon({ size = 18, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="3" y="4.5" width="18" height="16.5" rx="2.2" />
      <line x1="16" y1="2.5" x2="16" y2="6.5" />
      <line x1="8" y1="2.5" x2="8" y2="6.5" />
      <line x1="3" y1="9.5" x2="21" y2="9.5" />
      <path d="m9.2 15 1.8 1.8 3.8-3.8" />
    </svg>
  );
}

export function CheckCircleIcon({ size = 18, className }: AdminIconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.8 12.2 2.2 2.2 4.4-4.6" />
    </svg>
  );
}
