'use client';

import { useRouter } from 'next/navigation';
import VideoSlideshow from '../../../components/VideoSlideshow';
import { HeroFloralDivider } from '../../../components/FloralAccents';
import styles from './page.module.css';

export default function Home() {
  const router = useRouter();

  return (
    <main className={styles.main}>
      {/* Hero Section */}
      <section className={styles.hero} id="home">
        <div className={styles.topLine}></div>

        {/* Edge-Pinned Photorealistic Floral Framing (Never Cropped on Tall Screens) */}
        <div className={styles.heroFloralLeft} aria-hidden="true" />
        <div className={styles.heroFloralRight} aria-hidden="true" />
        <div className={styles.heroPetals} aria-hidden="true">
          <span className={`${styles.petal} ${styles.petal1}`} />
          <span className={`${styles.petal} ${styles.petal2}`} />
          <span className={`${styles.petal} ${styles.petal3}`} />
          <span className={`${styles.petal} ${styles.petal4}`} />
          <span className={`${styles.petal} ${styles.petal5}`} />
          <span className={`${styles.petal} ${styles.petal6}`} />
        </div>

        <div className={styles.heroContainer}>
          <div className={styles.heroEyebrow}>
            <span>MUNICIPALITY OF JASAAN</span>
            <span className={styles.eyebrowSeparator}>·</span>
            <span>ETERNAL REST CEMETERY PORTAL</span>
          </div>

          <h1 className={styles.heroTitle}>
            Eternal <span className={styles.heroTitleGold}>Rest</span>
          </h1>

          <HeroFloralDivider className={styles.heroFloralDivider} />

          <p className={styles.heroSubtitle}>
            Preserving memory. Honoring lives. Guiding families.
          </p>

          <p className={styles.heroTagline}>
            Proudly Serving Families with Dignity &amp; Respect
          </p>
        </div>

        {/* Cemetery Aerial Drone Showcase inside hero so floral framing extends seamlessly behind it */}
        <div className={styles.heroShowcaseWrap}>
          <VideoSlideshow embedded />
        </div>

        {/* Seamless bottom fade into page ivory so no horizontal cut is ever visible */}
        <div className={styles.heroBottomFade} aria-hidden="true" />
      </section>

      {/* Serene Botanical Transition Divider */}
      <div className={styles.sectionFloralBridge} aria-hidden="true">
        <HeroFloralDivider className={styles.sectionFloralBridgeSvg} />
      </div>

      {/* Quick Action Navigation Cards & Portal Highlights */}
      <section className={styles.portalActionsSection} aria-label="Quick navigation and portal highlights">
        <div className={styles.heroContainer}>
          <div className={styles.quickActionCards}>
            <button
              className={styles.actionCard}
              onClick={() => router.push('/grave-mapping')}
              aria-label="Locate a Grave in Cemetery Mapping"
            >
              <div className={styles.actionCardIcon}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" width="22" height="22">
                  <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"></polygon>
                  <line x1="9" y1="3" x2="9" y2="18"></line>
                </svg>
              </div>
              <div className={styles.actionCardContent}>
                <span className={styles.actionCardTitle}>Locate a Grave</span>
                <span className={styles.actionCardSub}>Interactive Cemetery Map</span>
              </div>
            </button>

            <button
              className={styles.actionCard}
              onClick={() => router.push('/inquiries')}
              aria-label="Submit an Inquiry or Request Assistance"
            >
              <div className={styles.actionCardIcon}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" width="22" height="22">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
                </svg>
              </div>
              <div className={styles.actionCardContent}>
                <span className={styles.actionCardTitle}>Submit Inquiry</span>
                <span className={styles.actionCardSub}>Burial Assistance &amp; Help</span>
              </div>
            </button>

            <button
              className={styles.actionCard}
              onClick={() => router.push('/announcements')}
              aria-label="View Public Announcements and Advisories"
            >
              <div className={styles.actionCardIcon}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" width="22" height="22">
                  <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
                  <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
                </svg>
              </div>
              <div className={styles.actionCardContent}>
                <span className={styles.actionCardTitle}>Announcements</span>
                <span className={styles.actionCardSub}>Public Notices &amp; Guidelines</span>
              </div>
            </button>
          </div>

          <div className={styles.desktopStats} aria-label="Cemetery portal highlights">
            <div className={styles.desktopStat}>
              <strong>8 AM – 5 PM</strong>
              <span>Daily Visiting Hours</span>
            </div>
            <div className={styles.desktopStat}>
              <strong>100%</strong>
              <span>Digitized Mapping</span>
            </div>
            <div className={styles.desktopStat}>
              <strong>24 / 7</strong>
              <span>Public Portal</span>
            </div>
            <div className={styles.desktopStat}>
              <strong>Jasaan</strong>
              <span>Municipal Cemetery</span>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
