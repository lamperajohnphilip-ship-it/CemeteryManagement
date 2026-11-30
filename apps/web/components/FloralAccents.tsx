'use client';

import React from 'react';

/**
 * Subtle, refined botanical SVG ornaments for the Eternal Rest User Portal.
 * Tuned for the "Emerald Garden & Ivory" light theme:
 * Deep Emerald (var(--primary-text)), Mint Sage (var(--primary-secondary)), Muted Sage (#4B6356),
 * Warm Brass (var(--brass)), Soft Ivory (#FAFBF9), and delicate blush-cream blooms.
 */

export function HeroFloralDivider({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 420 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="divBrassL" x1="0" y1="20" x2="148" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--brass)" stopOpacity="0" />
          <stop offset="100%" stopColor="var(--brass)" stopOpacity="0.85" />
        </linearGradient>
        <linearGradient id="divBrassR" x1="272" y1="20" x2="420" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--brass)" stopOpacity="0.85" />
          <stop offset="100%" stopColor="var(--brass)" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="ivoryBlossomCore" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="65%" stopColor="#F5E4E8" />
          <stop offset="100%" stopColor="#DFAAB8" />
        </radialGradient>
      </defs>

      {/* Delicate tapering warm brass hairlines */}
      <line x1="6" y1="20" x2="144" y2="20" stroke="url(#divBrassL)" strokeWidth="1.2" />
      <line x1="276" y1="20" x2="414" y2="20" stroke="url(#divBrassR)" strokeWidth="1.2" />

      {/* Left sage & emerald foliage */}
      <path d="M182 20C170 13 158 13 148 19C158 25 170 25 182 20Z" fill="var(--primary-secondary)" fillOpacity="0.85" />
      <path d="M192 19C185 10 175 7 166 10C172 18 182 21 192 19Z" fill="#5B9A7A" fillOpacity="0.8" />
      <path d="M190 21C183 30 173 33 164 30C170 22 180 19 190 21Z" fill="var(--primary-text)" fillOpacity="0.72" />
      <ellipse cx="144" cy="19" rx="3.8" ry="2.6" fill="var(--brass)" fillOpacity="0.85" />
      <circle cx="154" cy="12" r="2.2" fill="#E8C9D1" fillOpacity="0.95" />
      <circle cx="156" cy="27" r="2" fill="var(--brass)" fillOpacity="0.75" />

      {/* Right sage & emerald foliage */}
      <path d="M238 20C250 13 262 13 272 19C262 25 250 25 238 20Z" fill="var(--primary-secondary)" fillOpacity="0.85" />
      <path d="M228 19C235 10 245 7 254 10C248 18 238 21 228 19Z" fill="#5B9A7A" fillOpacity="0.8" />
      <path d="M230 21C237 30 247 33 256 30C250 22 240 19 230 21Z" fill="var(--primary-text)" fillOpacity="0.72" />
      <ellipse cx="276" cy="19" rx="3.8" ry="2.6" fill="var(--brass)" fillOpacity="0.85" />
      <circle cx="266" cy="12" r="2.2" fill="#E8C9D1" fillOpacity="0.95" />
      <circle cx="264" cy="27" r="2" fill="var(--brass)" fillOpacity="0.75" />

      {/* Center soft botanical garden rose */}
      <g transform="translate(210 20)">
        <ellipse cx="0" cy="-8.5" rx="5.8" ry="8" fill="#FFFFFF" stroke="#E2E8E4" strokeWidth="0.7" />
        <ellipse cx="0" cy="8.5" rx="5.8" ry="8" fill="#F6E2E7" stroke="#E4C4CC" strokeWidth="0.6" />
        <ellipse cx="-8.5" cy="0" rx="8" ry="5.8" fill="#FFFFFF" stroke="#E2E8E4" strokeWidth="0.7" />
        <ellipse cx="8.5" cy="0" rx="8" ry="5.8" fill="#F6E2E7" stroke="#E4C4CC" strokeWidth="0.6" />
        <ellipse
          cx="-6"
          cy="-6"
          rx="4.5"
          ry="6.8"
          transform="rotate(-45 -6 -6)"
          fill="#E8F3ED"
          fillOpacity="0.9"
        />
        <ellipse
          cx="6"
          cy="-6"
          rx="4.5"
          ry="6.8"
          transform="rotate(45 6 -6)"
          fill="#E8F3ED"
          fillOpacity="0.9"
        />
        <ellipse
          cx="-6"
          cy="6"
          rx="4.5"
          ry="6.8"
          transform="rotate(45 -6 6)"
          fill="#F9F3EA"
          fillOpacity="0.95"
        />
        <ellipse
          cx="6"
          cy="6"
          rx="4.5"
          ry="6.8"
          transform="rotate(-45 6 6)"
          fill="#F9F3EA"
          fillOpacity="0.95"
        />
        <circle cx="0" cy="0" r="5.5" fill="url(#ivoryBlossomCore)" />
        <circle cx="0" cy="0" r="2.3" fill="var(--brass)" />
      </g>
    </svg>
  );
}

/**
 * Subtle botanical corner sprig (muted sage eucalyptus, white lily, whisper blush rose, warm brass buds)
 * crafted for Pure White and Soft Ivory cards.
 */
export function CornerFloralSprig({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 220 185"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="emeraldSageLeaf" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#5B9A7A" />
          <stop offset="100%" stopColor="var(--primary-text)" />
        </linearGradient>
        <radialGradient id="ivoryLilyGrad" cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="68%" stopColor="#F5F0E6" />
          <stop offset="100%" stopColor="#DDD5C5" />
        </radialGradient>
        <radialGradient id="softBlushRose" cx="40%" cy="35%" r="70%">
          <stop offset="0%" stopColor="#FFF7F9" />
          <stop offset="60%" stopColor="#F2CDD6" />
          <stop offset="100%" stopColor="#D695A6" />
        </radialGradient>
      </defs>

      {/* Graceful stems */}
      <path
        d="M6 178C26 128 62 82 128 42C154 27 178 18 206 12"
        stroke="var(--primary-secondary)"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeOpacity="0.65"
      />
      <path
        d="M28 142C66 120 104 102 158 92"
        stroke="#4B6356"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeOpacity="0.55"
      />
      <path
        d="M52 104C50 68 62 38 86 14"
        stroke="#4B6356"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeOpacity="0.55"
      />

      {/* Emerald & Mint Sage eucalyptus leaves */}
      <path d="M40 124C16 112 12 90 26 74C44 84 52 104 40 124Z" fill="url(#emeraldSageLeaf)" fillOpacity="0.58" />
      <path d="M78 78C64 56 72 34 90 26C100 44 96 66 78 78Z" fill="url(#emeraldSageLeaf)" fillOpacity="0.52" />
      <path d="M102 106C118 86 140 80 156 90C144 108 122 116 102 106Z" fill="url(#emeraldSageLeaf)" fillOpacity="0.55" />
      <path d="M138 44C152 26 174 22 190 30C178 46 156 52 138 44Z" fill="url(#emeraldSageLeaf)" fillOpacity="0.48" />
      <path d="M54 148C74 134 96 136 108 150C90 160 70 160 54 148Z" fill="url(#emeraldSageLeaf)" fillOpacity="0.48" />
      <path d="M22 152C6 136 6 116 18 104C32 118 34 136 22 152Z" fill="url(#emeraldSageLeaf)" fillOpacity="0.42" />

      {/* Ivory White Lily */}
      <g transform="translate(68 82) rotate(-18)">
        <path d="M0 0C-10 -15 -8 -32 0 -39C8 -32 10 -15 0 0Z" fill="url(#ivoryLilyGrad)" stroke="#D5DFD9" strokeWidth="0.7" />
        <path d="M0 0C-15 -10 -30 -6 -36 3C-26 10 -12 10 0 0Z" fill="url(#ivoryLilyGrad)" stroke="#D5DFD9" strokeWidth="0.7" />
        <path d="M0 0C15 -10 30 -6 36 3C26 10 12 10 0 0Z" fill="url(#ivoryLilyGrad)" stroke="#D5DFD9" strokeWidth="0.7" />
        <path d="M0 0C-12 10 -18 24 -12 33C-2 26 4 14 0 0Z" fill="url(#ivoryLilyGrad)" stroke="#D5DFD9" strokeWidth="0.7" />
        <path d="M0 0C12 10 18 24 12 33C2 26 -4 14 0 0Z" fill="url(#ivoryLilyGrad)" stroke="#D5DFD9" strokeWidth="0.7" />
        <path d="M0 0L-6 -12M0 0L0 -15M0 0L6 -11" stroke="var(--primary-secondary)" strokeWidth="1" strokeLinecap="round" />
        <circle cx="-6" cy="-12" r="1.7" fill="var(--brass)" />
        <circle cx="0" cy="-15" r="1.8" fill="var(--brass)" />
        <circle cx="6" cy="-11" r="1.7" fill="var(--brass)" />
        <circle cx="0" cy="0" r="3.2" fill="var(--brass)" />
      </g>

      {/* Subtle Blush Garden Rose */}
      <g transform="translate(132 48) rotate(10)">
        <circle cx="0" cy="0" r="19" fill="url(#softBlushRose)" fillOpacity="0.78" />
        <ellipse cx="-7" cy="-5" rx="8.5" ry="10.5" fill="#FFF7F9" fillOpacity="0.88" />
        <ellipse cx="7" cy="-3" rx="8" ry="10" fill="#E8B0BF" fillOpacity="0.72" />
        <ellipse cx="0" cy="6" rx="10" ry="7.5" fill="#FFFFFF" fillOpacity="0.86" />
        <path
          d="M-6 -1C-4 -6 2 -8 6 -5C9 -2 8 4 4 6C-1 8 -6 5 -5 0C-4 -3 0 -4 3 -2C5 0 3 3 0 2"
          stroke="#C77E92"
          strokeWidth="1.15"
          strokeLinecap="round"
        />
        <circle cx="0" cy="0" r="2.4" fill="var(--brass)" />
      </g>

      {/* Warm Brass & Cream Buds */}
      <g fill="var(--brass)" fillOpacity="0.65">
        <ellipse cx="86" cy="18" rx="4.6" ry="6.4" transform="rotate(-12 86 18)" />
        <ellipse cx="75" cy="30" rx="4" ry="5.5" transform="rotate(-24 75 30)" />
        <ellipse cx="182" cy="16" rx="4.2" ry="5.8" transform="rotate(34 182 16)" />
        <ellipse cx="160" cy="91" rx="4.4" ry="3.5" />
      </g>
    </svg>
  );
}

/**
 * Refined botanical white-rose icon for the "Offer a White Rose" tribute button.
 */
export function WhiteRoseIcon({ size = 19 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d="M12 20.5V13.5M12 16C9.5 16 7.5 14.5 7 12.5C9 12.2 10.8 13.4 12 15.2M12 17C14.5 17 16.5 15.5 17 13.5C15 13.2 13.2 14.4 12 16.2"
        stroke="var(--primary-secondary)"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="8.5" r="5" fill="#FFFFFF" stroke="#D5DFD9" strokeWidth="1" />
      <circle cx="12" cy="8.5" r="3.4" fill="#F2CDD6" fillOpacity="0.55" />
      <path
        d="M9.4 8.2C10.1 6.7 11.4 6.1 12.7 6.5C13.9 7 14.3 8.3 13.7 9.4C13 10.5 11.3 10.6 10.5 9.8C9.9 9.1 10.1 8 11 7.6C11.7 7.3 12.5 7.9 12.2 8.6"
        stroke="#C77E92"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <circle cx="12" cy="8.5" r="1.15" fill="var(--brass)" />
    </svg>
  );
}
