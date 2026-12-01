import Image from "next/image";
import Link from "@/components/transition/TransitionLink";
import WarpText from "@/components/ui/WarpText/WarpText";
import HeroToday from "./HeroToday";

const PAINTING = "/images/vidyarambha.jpg";

/**
 * The landing page: the Vidyarambha painting behind everything, and the way
 * in on the same cream card the sign-in page uses.
 *
 * Wide screens: the painting is shown whole on the right (teacher and both
 * pupils never covered); the same painting, softly blurred, carries on under
 * the card on the left so the page reads as one picture. Everything on the
 * card hangs from one left edge.
 *
 * Phones, tablets and near-square screens: the painting as a plate across
 * the top, the words beneath it on the cream ground.
 */
export default function Hero() {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-bg" aria-hidden="true">
        <Image src={PAINTING} alt="" fill priority sizes="100vw" quality={40} />
      </div>

      <figure className="hero-art">
        <Image
          src={PAINTING}
          alt="Painting: Krishna and Balarama sit in a meadow while their teacher, Sandipani Muni, points to a palm-leaf text."
          fill
          priority
          sizes="(max-width: 1100px) 100vw, 72vw"
        />
        <figcaption className="hero-caption">Vidyarambha, the beginning of learning</figcaption>
      </figure>

      <div className="hero-card">
        <header className="hero-mast">
          <Image className="hero-crest" src="/images/app-login-logo.png" alt="School crest" width={257} height={220} priority />
          <div className="hero-mast-text">
            <p className="hero-school">Bhaktivedanta Gurukula &amp; International School</p>
            <HeroToday />
          </div>
        </header>

        <div className="hero-name">
          <h1 id="hero-title" className="hero-title">
            {/* The word is drawn on a canvas; the real text is here for
                screen readers, search and copy. */}
            <span className="sr-only">BG-SAAR</span>
            <span className="hero-title-art" aria-hidden="true">
              <WarpText
                text="BG-SAAR"
                className="hero-title-warp"
                warpStrength={0.06}
                warpScale={1.6}
                speed={0.5}
                lens="bulge"
                pointerInfluence={0.38}
                pointerStrength={0.32}
                refraction={0.012}
                // Dark letters on cream: a gentle colour split keeps the
                // edges crisp.
                chromatic={0.08}
                idleDrift={0.18}
                ripple
                clickRipple
                intro
                // A little larger than the column needs; WarpText shrinks it
                // to fit, so the word always lands at the column's width.
                fontSize="calc(100cqi / 3.2)"
                fontWeight={700}
                fontFamily="var(--font-fraunces), Georgia, serif"
                letterSpacing="-0.03em"
                lineHeight={0.95}
              />
            </span>
          </h1>
          <p className="hero-full">System for Attendance &amp; Achievement Reporting</p>
        </div>

        <p className="hero-lede">
          Registers for every checkpoint, gate sign-outs and printed reports, for the whole school day.
        </p>

        <div className="hero-act">
          <Link className="dashboard-link" href="/login">
            <span>Sign in to the dashboard</span>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden="true">
              <path d="M4 12h15M13 5l7 7-7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Link>
          <p className="hero-help">Use the login details the school office gave you.</p>
        </div>
      </div>
    </section>
  );
}
