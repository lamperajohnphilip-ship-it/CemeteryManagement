export type ShowcaseMediaType = 'image' | 'gif' | 'video';
export type ShowcaseMediaFit = 'cover' | 'contain';

export interface ShowcaseSlideItem {
  id: string;
  tag: string;
  title: string;
  subtitle: string;
  src: string;
  alt: string;
  mediaType: ShowcaseMediaType;
  fit: ShowcaseMediaFit;
  highlight: string;
  enabled: boolean;
}

export interface CemeteryShowcaseConfig {
  enabled: boolean;
  eyebrow: string;
  sectionTitle: string;
  sectionDescription: string;
  autoPlay: boolean;
  autoAdvanceSeconds: number;
  showExploreMapCta: boolean;
  slides: ShowcaseSlideItem[];
}

export const MAX_SHOWCASE_SLIDES = 12;

export const DEFAULT_CEMETERY_SHOWCASE_SLIDES: ShowcaseSlideItem[] = [
  {
    id: 'drone',
    tag: 'Aerial Drone Shot',
    title: 'Jasaan Municipal Cemetery',
    subtitle: 'Continuous aerial overview of the peaceful memorial grounds',
    src: '/cemetery-drone-showcase.gif',
    alt: 'Aerial drone view of Jasaan Municipal Cemetery grounds',
    mediaType: 'gif',
    fit: 'cover',
    highlight: 'Live Drone Flyover',
    enabled: true,
  },
  {
    id: 'grounds',
    tag: 'Grounds Overview',
    title: 'Lower & Upper Cemetery Sections',
    subtitle: 'Mapped pathways, landmarks, and memorial zones for easy navigation',
    src: '/public-cemetery-layout-cropped.png',
    alt: 'Overview of the public cemetery grounds layout',
    mediaType: 'image',
    fit: 'contain',
    highlight: 'Mapped Grounds',
    enabled: true,
  },
  {
    id: 'layout',
    tag: 'Plot Reference',
    title: 'Digitized Grave Plot Grid',
    subtitle: 'Organized block and lot references connected to the interactive locator',
    src: '/cemetery-layout-reference.png',
    alt: 'Reference layout of the cemetery grave plots',
    mediaType: 'image',
    fit: 'contain',
    highlight: 'Plot Directory',
    enabled: true,
  },
];

export const DEFAULT_CEMETERY_SHOWCASE_CONFIG: CemeteryShowcaseConfig = {
  enabled: true,
  eyebrow: 'A PLACE OF REMEMBRANCE',
  sectionTitle: 'Cemetery Showcase',
  sectionDescription:
    'Experience an aerial tour of Jasaan Municipal Cemetery and explore its digitized grounds.',
  autoPlay: true,
  autoAdvanceSeconds: 7.5,
  showExploreMapCta: true,
  slides: DEFAULT_CEMETERY_SHOWCASE_SLIDES,
};

export function isValidShowcaseMediaUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  // Allow root-relative public paths (not protocol-relative //) or https:// URLs
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return !/[\s"'<>]/.test(trimmed);
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function inferShowcaseMediaType(src: string): ShowcaseMediaType {
  const clean = src.split('?')[0]?.split('#')[0]?.toLowerCase() ?? '';
  if (clean.endsWith('.gif')) return 'gif';
  if (clean.endsWith('.mp4') || clean.endsWith('.webm') || clean.endsWith('.mov')) {
    return 'video';
  }
  return 'image';
}

function clampString(value: unknown, fallback: string, maxLength: number): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : fallback;
}

export function normalizeShowcaseSlide(raw: unknown, fallbackIndex: number): ShowcaseSlideItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const src = typeof item.src === 'string' ? item.src.trim() : '';
  if (!isValidShowcaseMediaUrl(src)) return null;

  const inferred = inferShowcaseMediaType(src);
  const mediaType: ShowcaseMediaType =
    item.mediaType === 'gif' || item.mediaType === 'video' || item.mediaType === 'image'
      ? item.mediaType
      : item.isGif === true
        ? 'gif'
        : inferred;

  const fit: ShowcaseMediaFit = item.fit === 'contain' ? 'contain' : 'cover';
  const idRaw = typeof item.id === 'string' ? item.id.trim().replace(/[^a-zA-Z0-9_-]/g, '') : '';
  const title = clampString(item.title, `Cemetery View ${fallbackIndex + 1}`, 120);

  return {
    id: idRaw ? idRaw.slice(0, 64) : `slide-${fallbackIndex + 1}`,
    tag: clampString(item.tag, mediaType === 'video' ? 'Aerial Video' : mediaType === 'gif' ? 'Aerial Drone Shot' : 'Grounds Photo', 48),
    title,
    subtitle: clampString(item.subtitle, '', 220),
    src,
    alt: clampString(item.alt, title, 180),
    mediaType,
    fit,
    highlight: clampString(item.highlight, title.slice(0, 32), 40),
    enabled: item.enabled !== false,
  };
}

export function normalizeShowcaseConfig(raw: unknown): CemeteryShowcaseConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_CEMETERY_SHOWCASE_CONFIG,
      slides: DEFAULT_CEMETERY_SHOWCASE_SLIDES.map((slide) => ({ ...slide })),
    };
  }

  const input = raw as Record<string, unknown>;
  const rawSlides = Array.isArray(input.slides) ? input.slides : null;
  const seenIds = new Set<string>();
  const normalizedSlides: ShowcaseSlideItem[] = [];

  if (rawSlides) {
    for (let i = 0; i < rawSlides.length && normalizedSlides.length < MAX_SHOWCASE_SLIDES; i += 1) {
      const parsed = normalizeShowcaseSlide(rawSlides[i], i);
      if (!parsed) continue;
      let uniqueId = parsed.id;
      let suffix = 2;
      while (seenIds.has(uniqueId)) {
        uniqueId = `${parsed.id}-${suffix}`;
        suffix += 1;
      }
      seenIds.add(uniqueId);
      normalizedSlides.push({ ...parsed, id: uniqueId });
    }
  }

  const secondsRaw = Number(input.autoAdvanceSeconds);
  const autoAdvanceSeconds =
    Number.isFinite(secondsRaw) && secondsRaw >= 3 && secondsRaw <= 30
      ? Math.round(secondsRaw * 10) / 10
      : DEFAULT_CEMETERY_SHOWCASE_CONFIG.autoAdvanceSeconds;

  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : true,
    eyebrow: clampString(input.eyebrow, DEFAULT_CEMETERY_SHOWCASE_CONFIG.eyebrow, 80),
    sectionTitle: clampString(input.sectionTitle, DEFAULT_CEMETERY_SHOWCASE_CONFIG.sectionTitle, 100),
    sectionDescription: clampString(
      input.sectionDescription,
      DEFAULT_CEMETERY_SHOWCASE_CONFIG.sectionDescription,
      260
    ),
    autoPlay: typeof input.autoPlay === 'boolean' ? input.autoPlay : true,
    autoAdvanceSeconds,
    showExploreMapCta:
      typeof input.showExploreMapCta === 'boolean' ? input.showExploreMapCta : true,
    slides:
      rawSlides !== null
        ? normalizedSlides
        : DEFAULT_CEMETERY_SHOWCASE_SLIDES.map((slide) => ({ ...slide })),
  };
}
