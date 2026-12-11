import type { CemeteryLandmarkType } from '../lib/cemetery-map';

interface CemeteryLandmarkIconProps {
  type: CemeteryLandmarkType;
}

/**
 * Crisp, scalable architectural SVG landmark badges for the Cemetery Vector Map.
 * Stays razor-sharp at every zoom level with consistent white-ring contrast and color coding.
 */
export default function CemeteryLandmarkIcon({ type }: CemeteryLandmarkIconProps) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 40 40"
      fill="none"
      style={{
        width: '100%',
        height: '100%',
        display: 'block',
        filter: 'drop-shadow(0 2px 3px rgba(17, 30, 22, 0.34))',
      }}
    >
      {/* Parking — Royal Sapphire Rounded Emblem */}
      {type === 'parking' && (
        <g>
          <rect
            x="3"
            y="3"
            width="34"
            height="34"
            rx="10"
            fill="#1D4ED8"
            stroke="#FFFFFF"
            strokeWidth="2.4"
          />
          <rect
            x="6.5"
            y="6.5"
            width="27"
            height="27"
            rx="7"
            stroke="rgba(255,255,255,0.32)"
            strokeWidth="1.1"
          />
          <path
            d="M15 29V11.5h6.4c3.4 0 5.6 2 5.6 5.1s-2.2 5.2-5.6 5.2H18.4V29H15Zm3.4-10.1h2.7c1.6 0 2.5-.8 2.5-2.3s-.9-2.2-2.5-2.2h-2.7v4.5Z"
            fill="#FFFFFF"
          />
        </g>
      )}

      {/* Gate — Antique Brass / Gold Memorial Archway */}
      {type === 'gate' && (
        <g>
          <circle
            cx="20"
            cy="20"
            r="17"
            fill="#B5832E"
            stroke="#FFFFFF"
            strokeWidth="2.4"
          />
          <circle
            cx="20"
            cy="20"
            r="13.8"
            stroke="rgba(255,248,225,0.38)"
            strokeWidth="1"
          />
          {/* Pillars + Arched Gate Crown */}
          <path
            d="M11 28V16.5M29 28V16.5M9.5 28h21"
            stroke="#FFFDF7"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <path
            d="M11 17.5a9 8.2 0 0 1 18 0"
            stroke="#FFFDF7"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <path
            d="M15.5 28v-7.2a4.5 4.5 0 0 1 9 0V28M20 12.2V9.5M18.3 10.8h3.4"
            stroke="#FFF4D1"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      )}

      {/* Chapel — Deep Burgundy Sanctuary & Cross Spire */}
      {type === 'chapel' && (
        <g>
          <circle
            cx="20"
            cy="20"
            r="17"
            fill="#8B263E"
            stroke="#FFFFFF"
            strokeWidth="2.4"
          />
          <circle
            cx="20"
            cy="20"
            r="13.8"
            stroke="rgba(255,235,240,0.34)"
            strokeWidth="1"
          />
          {/* Cross at top */}
          <path
            d="M20 8.5v5.5M17.6 10.6h4.8"
            stroke="#FFFDF8"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {/* Roof + Chapel Body + Arched Door */}
          <path
            d="M11.5 28.5V19l8.5-5.2 8.5 5.2v9.5h-5.8v-5.2a2.7 2.7 0 0 0-5.4 0v5.2h-5.8Z"
            fill="#FFFDF8"
          />
        </g>
      )}

      {/* Restroom — Clean Teal Emblem */}
      {type === 'restroom' && (
        <g>
          <rect
            x="3"
            y="3"
            width="34"
            height="34"
            rx="10"
            fill="#0F766E"
            stroke="#FFFFFF"
            strokeWidth="2.4"
          />
          <line
            x1="20"
            y1="10.5"
            x2="20"
            y2="29.5"
            stroke="rgba(255,255,255,0.45)"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          {/* Left silhouette */}
          <circle cx="13.5" cy="13" r="2.2" fill="#FFFFFF" />
          <path
            d="M10.8 22.5v-4.2a2.7 2.7 0 0 1 5.4 0v4.2h-1.4V28h-2.6v-5.5h-1.4Z"
            fill="#FFFFFF"
          />
          {/* Right silhouette */}
          <circle cx="26.5" cy="13" r="2.2" fill="#FFFFFF" />
          <path
            d="M24.2 17.5a2.3 2.3 0 0 1 4.6 0l1.2 5.6h-2.2V28h-2.6v-4.9H23l1.2-5.6Z"
            fill="#FFFFFF"
          />
        </g>
      )}

      {/* Other Location — Royal Plum Pin with Star */}
      {type === 'other' && (
        <g>
          <path
            d="M20 36.5c0 0 12.5-10.6 12.5-20.2a12.5 12.5 0 1 0-25 0c0 9.6 12.5 20.2 12.5 20.2Z"
            fill="#6D4C91"
            stroke="#FFFFFF"
            strokeWidth="2.3"
            strokeLinejoin="round"
          />
          <circle cx="20" cy="16.2" r="6.2" fill="#FFF7DC" />
          <path
            d="m20 11.7 1.3 2.7 3 .4-2.2 2.1.5 3-2.6-1.4-2.6 1.4.5-3-2.2-2.1 3-.4 1.3-2.7Z"
            fill="#D4942A"
          />
        </g>
      )}
    </svg>
  );
}
