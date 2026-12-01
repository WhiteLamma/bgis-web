import Image from "next/image";
import Link from "@/components/transition/TransitionLink";

export const metadata = { title: "Page not found" };

/**
 * Any address that is not a page: a mistyped link, or an old bookmark. Set
 * like the sign-in page (ivory ground, crest, teal pill) so it reads as part
 * of BG-SAAR rather than a browser error, and gives the two ways back.
 */
export default function NotFound() {
  return (
    <main className="nf-page">
      <div className="nf-column">
        <Image className="nf-crest" src="/images/app-login-logo.png" alt="Bhaktivedanta Gurukula and International School crest" width={257} height={220} priority />
        <h1 className="nf-title">This page isn&rsquo;t here</h1>
        <p className="nf-text">The link may be mistyped, or the page has moved. Your registers and reports are safe in the dashboard.</p>
        <div className="nf-actions">
          <Link className="dashboard-link" href="/dashboard">
            <span>Go to the dashboard</span>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden="true">
              <path d="M4 12h15M13 5l7 7-7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Link>
          <Link className="nf-home" href="/">Back to the home page</Link>
        </div>
      </div>
    </main>
  );
}
