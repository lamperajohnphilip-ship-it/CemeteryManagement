'use client';

import Image from 'next/image';
import { useState } from 'react';
import styles from './VideoSlideshow.module.css';

const slides = [
  {
    src: '/public-cemetery-layout-cropped.png',
    alt: 'Overview of the public cemetery map',
    caption: 'Jasaan Public Cemetery',
  },
  {
    src: '/cemetery-layout-reference.png',
    alt: 'Reference layout of the cemetery grounds',
    caption: 'Cemetery Layout',
  },
  {
    src: '/cemetery-labeled-draft.png',
    alt: 'Labeled draft of cemetery grave plots',
    caption: 'Grave Plot Map',
  },
];

export default function VideoSlideshow() {
  const [activeIndex, setActiveIndex] = useState(0);
  const activeSlide = slides[activeIndex];
  if (!activeSlide) return null;

  const showSlide = (index: number) => {
    setActiveIndex((index + slides.length) % slides.length);
  };

  return (
    <section id="video-tour" className={styles.section} aria-label="Cemetery showcase">
      <div className={styles.container}>
        <p className={styles.eyebrow}>A PLACE OF REMEMBRANCE</p>
        <h2 className={styles.title}>Cemetery Showcase</h2>
        <p className={styles.description}>
          Explore the cemetery grounds and grave plot map.
        </p>

        <div className={styles.viewer} aria-live="polite">
          <Image
            key={activeSlide.src}
            className={styles.image}
            src={activeSlide.src}
            alt={activeSlide.alt}
            fill
            sizes="(max-width: 900px) 100vw, 900px"
            priority={activeIndex === 0}
          />
          <p className={styles.caption}>{activeSlide.caption}</p>
          <button
            type="button"
            className={`${styles.control} ${styles.previous}`}
            onClick={() => showSlide(activeIndex - 1)}
            aria-label="Show previous cemetery image"
          >
            ‹
          </button>
          <button
            type="button"
            className={`${styles.control} ${styles.next}`}
            onClick={() => showSlide(activeIndex + 1)}
            aria-label="Show next cemetery image"
          >
            ›
          </button>
        </div>

        <div className={styles.indicators} aria-label="Choose a cemetery image">
          {slides.map((slide, index) => (
            <button
              key={slide.src}
              type="button"
              className={`${styles.indicator} ${index === activeIndex ? styles.activeIndicator : ''}`}
              onClick={() => showSlide(index)}
              aria-label={`Show ${slide.caption}`}
              aria-current={index === activeIndex ? 'true' : undefined}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
