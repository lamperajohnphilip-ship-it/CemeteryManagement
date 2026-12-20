'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import styles from './VideoSlideshow.module.css';

interface ShowcaseSlide {
  id: string;
  tag: string;
  title: string;
  subtitle: string;
  src: string;
  alt: string;
  isGif?: boolean;
  fit: 'cover' | 'contain';
  highlight: string;
}

// Replace apps/web/public/cemetery-drone-showcase.gif with your own drone shot GIF anytime
const SHOWCASE_SLIDES: ShowcaseSlide[] = [
  {
    id: 'drone',
    tag: 'Aerial Drone Shot',
    title: 'Jasaan Municipal Cemetery',
    subtitle: 'Continuous aerial overview of the peaceful memorial grounds',
    src: '/cemetery-drone-showcase.gif',
    alt: 'Aerial drone view of Jasaan Municipal Cemetery grounds',
    isGif: true,
    fit: 'cover',
    highlight: 'Live Drone Flyover',
  },
  {
    id: 'grounds',
    tag: 'Grounds Overview',
    title: 'Lower & Upper Cemetery Sections',
    subtitle: 'Mapped pathways, landmarks, and memorial zones for easy navigation',
    src: '/public-cemetery-layout-cropped.png',
    alt: 'Overview of the public cemetery grounds layout',
    fit: 'contain',
    highlight: 'Mapped Grounds',
  },
  {
    id: 'layout',
    tag: 'Plot Reference',
    title: 'Digitized Grave Plot Grid',
    subtitle: 'Organized block and lot references connected to the interactive locator',
    src: '/cemetery-layout-reference.png',
    alt: 'Reference layout of the cemetery grave plots',
    fit: 'contain',
    highlight: 'Plot Directory',
  },
];

const AUTO_ADVANCE_MS = 7500;

export default function VideoSlideshow() {
  const [activeIndex, setActiveIndex] = useState(0);
  const [autoPlay, setAutoPlay] = useState(true);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const activeSlide = SHOWCASE_SLIDES[activeIndex] ?? SHOWCASE_SLIDES[0]!;

  const goPrev = useCallback(() => {
    setActiveIndex((prev) => (prev - 1 + SHOWCASE_SLIDES.length) % SHOWCASE_SLIDES.length);
  }, []);

  const goNext = useCallback(() => {
    setActiveIndex((prev) => (prev + 1) % SHOWCASE_SLIDES.length);
  }, []);

  // Gentle auto-tour cycling (pauses while fullscreen lightbox is open or paused by user)
  useEffect(() => {
    if (!autoPlay || lightboxOpen) return;
    const timer = setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % SHOWCASE_SLIDES.length);
    }, AUTO_ADVANCE_MS);
    return () => clearInterval(timer);
  }, [autoPlay, lightboxOpen, activeIndex]);

  // Keyboard shortcuts when lightbox is open
  useEffect(() => {
    if (!lightboxOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false);
      else if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === 'ArrowRight') goNext();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [lightboxOpen, goPrev, goNext]);

  return (
    <section id="video-tour" className={styles.section} aria-label="Cemetery showcase">
      <div className={styles.container}>
        <div className={styles.headerBlock}>
          <p className={styles.eyebrow}>A PLACE OF REMEMBRANCE</p>
          <h2 className={styles.title}>Cemetery Showcase</h2>
          <p className={styles.description}>
            Experience an aerial tour of Jasaan Municipal Cemetery and explore its digitized grounds.
          </p>
        </div>

        {/* Cinema Showcase Frame */}
        <div className={styles.cinemaCard}>
          <div className={styles.viewer}>
            {/* Top-left live aerial pill */}
            <div className={styles.topOverlay}>
              <span className={styles.badge}>
                <span className={styles.badgeDot} aria-hidden="true" />
                {activeSlide.tag}
              </span>

              <div className={styles.topTools}>
                <button
                  type="button"
                  className={styles.toolBtn}
                  onClick={() => setAutoPlay((v) => !v)}
                  aria-label={autoPlay ? 'Pause auto tour' : 'Play auto tour'}
                  title={autoPlay ? 'Pause tour' : 'Play tour'}
                >
                  {autoPlay ? (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <rect x="6" y="4" width="4" height="16" rx="1" />
                      <rect x="14" y="4" width="4" height="16" rx="1" />
                    </svg>
                  ) : (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <polygon points="6 4 20 12 6 20 6 4" />
                    </svg>
                  )}
                  <span>{autoPlay ? 'Auto Tour' : 'Paused'}</span>
                </button>

                <button
                  type="button"
                  className={styles.toolBtn}
                  onClick={() => setLightboxOpen(true)}
                  aria-label="Expand showcase fullscreen"
                  title="Theater view"
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="15 3 21 3 21 9" />
                    <polyline points="9 21 3 21 3 15" />
                    <line x1="21" y1="3" x2="14" y2="10" />
                    <line x1="3" y1="21" x2="10" y2="14" />
                  </svg>
                  <span>Expand</span>
                </button>
              </div>
            </div>

            {/* Active Visual (GIF plays smoothly; static views get gentle aerial drift) */}
            <div key={activeSlide.id} className={styles.mediaStage}>
              <Image
                className={`${styles.image} ${
                  activeSlide.fit === 'cover' ? styles.imageCover : styles.imageContain
                } ${!activeSlide.isGif ? styles.kenBurns : ''}`}
                src={activeSlide.src}
                alt={activeSlide.alt}
                fill
                unoptimized={Boolean(activeSlide.isGif)}
                priority={activeIndex === 0}
                sizes="(max-width: 1020px) 100vw, 1020px"
              />
            </div>

            {/* Prev / Next Floating Controls */}
            <button
              type="button"
              className={`${styles.navArrow} ${styles.navPrev}`}
              onClick={goPrev}
              aria-label="Previous showcase view"
            >
              ‹
            </button>
            <button
              type="button"
              className={`${styles.navArrow} ${styles.navNext}`}
              onClick={goNext}
              aria-label="Next showcase view"
            >
              ›
            </button>

            {/* Bottom Glass Caption & Map CTA */}
            <div className={styles.captionBar}>
              <div className={styles.captionCopy}>
                <span className={styles.captionIndex}>
                  0{activeIndex + 1} / 0{SHOWCASE_SLIDES.length}
                </span>
                <h3 className={styles.captionTitle}>{activeSlide.title}</h3>
                <p className={styles.captionSub}>{activeSlide.subtitle}</p>
              </div>

              <Link href="/grave-mapping" className={styles.mapCtaBtn}>
                Explore Interactive Map →
              </Link>
            </div>

            {/* Animated Tour Progress Bar */}
            <div className={styles.progressTrack} aria-hidden="true">
              <div
                key={`${activeSlide.id}-${autoPlay ? 'play' : 'pause'}`}
                className={`${styles.progressFill} ${autoPlay && !lightboxOpen ? styles.progressRunning : ''}`}
                style={{ animationDuration: `${AUTO_ADVANCE_MS}ms` }}
              />
            </div>
          </div>

          {/* Interactive Filmstrip Selector Cards */}
          <div className={styles.filmstrip} role="tablist" aria-label="Choose cemetery showcase view">
            {SHOWCASE_SLIDES.map((slide, index) => {
              const isActive = index === activeIndex;
              return (
                <button
                  key={slide.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`${styles.thumbCard} ${isActive ? styles.thumbCardActive : ''}`}
                  onClick={() => setActiveIndex(index)}
                >
                  <div className={styles.thumbPreview}>
                    <Image
                      src={slide.src}
                      alt={slide.alt}
                      fill
                      unoptimized={Boolean(slide.isGif)}
                      sizes="140px"
                      className={styles.thumbImg}
                    />
                    {slide.isGif && <span className={styles.gifChip}>GIF</span>}
                  </div>
                  <div className={styles.thumbInfo}>
                    <span className={styles.thumbNum}>0{index + 1} · {slide.highlight}</span>
                    <span className={styles.thumbTitle}>{slide.title}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Fullscreen Theater Lightbox */}
      {lightboxOpen && (
        <div
          className={styles.lightboxBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={activeSlide.title}
          onClick={() => setLightboxOpen(false)}
        >
          <div className={styles.lightboxInner} onClick={(e) => e.stopPropagation()}>
            <div className={styles.lightboxHeader}>
              <div>
                <span className={styles.lightboxTag}>{activeSlide.tag}</span>
                <h3 className={styles.lightboxTitle}>{activeSlide.title}</h3>
              </div>
              <button
                type="button"
                className={styles.lightboxClose}
                onClick={() => setLightboxOpen(false)}
                aria-label="Close fullscreen showcase"
              >
                ×
              </button>
            </div>

            <div className={styles.lightboxStage}>
              <Image
                src={activeSlide.src}
                alt={activeSlide.alt}
                fill
                unoptimized={Boolean(activeSlide.isGif)}
                sizes="95vw"
                className={styles.lightboxImg}
              />
              <button
                type="button"
                className={`${styles.navArrow} ${styles.navPrev}`}
                onClick={goPrev}
                aria-label="Previous view"
              >
                ‹
              </button>
              <button
                type="button"
                className={`${styles.navArrow} ${styles.navNext}`}
                onClick={goNext}
                aria-label="Next view"
              >
                ›
              </button>
            </div>

            <div className={styles.lightboxFooter}>
              <span>{activeSlide.subtitle}</span>
              <span>
                0{activeIndex + 1} / 0{SHOWCASE_SLIDES.length}
              </span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
