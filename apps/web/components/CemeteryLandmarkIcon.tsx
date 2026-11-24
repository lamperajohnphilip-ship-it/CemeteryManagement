import Image from 'next/image';
import type { CemeteryLandmarkType } from '../lib/cemetery-map';

interface CemeteryLandmarkIconProps {
  type: CemeteryLandmarkType;
}

const suppliedIcons: Partial<Record<CemeteryLandmarkType, string>> = {
  parking: '/landmarks/parking-sign.png',
  restroom: '/landmarks/accessible-restroom.png',
  gate: '/landmarks/gate-arch.png',
};

export default function CemeteryLandmarkIcon({ type }: CemeteryLandmarkIconProps) {
  const suppliedIcon = suppliedIcons[type];
  if (suppliedIcon) {
    const filter = type === 'restroom'
      ? 'brightness(0) saturate(100%) invert(38%) sepia(87%) saturate(1016%) hue-rotate(163deg) brightness(92%) contrast(96%) drop-shadow(0 1px 1px rgba(255, 255, 255, 0.9))'
      : type === 'gate'
        ? 'brightness(0) saturate(100%) invert(68%) sepia(82%) saturate(1084%) hue-rotate(351deg) brightness(102%) contrast(100%) drop-shadow(0 1px 1px rgba(31, 27, 21, 0.9))'
        : 'drop-shadow(0 1px 2px rgba(20, 33, 25, 0.8))';
    return (
      <Image
        src={suppliedIcon}
        width={48}
        height={48}
        alt=""
        aria-hidden="true"
        draggable={false}
        style={{ filter }}
      />
    );
  }

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox={type === 'chapel' ? '0 0 48 48' : '0 0 24 24'}
      fill="none"
    >
      {type === 'chapel' && (
        <g fill="#8b3047" fillRule="evenodd">
          <path d="M3 44V27l14-8v-7l7-6 7 6v7l14 8v17H30V31a6 6 0 0 0-12 0v13Zm5-13h4v5H8Zm28 0h4v5h-4Z" />
          <path d="M22 1h4v4h4v4h-4v5h-4V9h-4V5h4Z" />
        </g>
      )}
      {type === 'other' && (
        <g strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 22s7-6.2 7-13a7 7 0 1 0-14 0c0 6.8 7 13 7 13Z" fill="#8768a4" stroke="#55436e" strokeWidth="1.5" />
          <circle cx="12" cy="9" r="3.3" fill="#fff3c8" stroke="#c28a39" strokeWidth="1.2" />
          <path d="m12 6.9.7 1.4 1.5.2-1.1 1-.2 1.5-1.3-.7-1.3.7.2-1.5-1.1-1 1.5-.2Z" fill="#e3a940" />
        </g>
      )}
    </svg>
  );
}
