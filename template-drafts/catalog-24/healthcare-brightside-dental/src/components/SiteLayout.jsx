import React, { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { hours, nav, site } from "../data/site.js";
import { Icon } from "./Icon.jsx";
import { Logo } from "./Logo.jsx";

/** Scroll to top (or to a hash target) and move focus to <main> on route changes. */
function useRouteFocus(pathname, hash) {
  const first = useRef(true);
  useEffect(() => {
    if (hash) {
      document.getElementById(hash.slice(1))?.scrollIntoView();
      return;
    }
    window.scrollTo(0, 0);
    if (first.current) {
      first.current = false;
      return;
    }
    document.getElementById("main")?.focus({ preventScroll: true });
  }, [pathname, hash]);
}

function MobileMenu({ open, onClose }) {
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  return (
    <dialog ref={dialog} className="menu-sheet" aria-label="Site menu" onClose={onClose}>
      <div className="menu-sheet__top">
        <Logo onClick={onClose} />
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close menu">
          <Icon name="close" size={22} />
        </button>
      </div>
      <nav aria-label="Mobile">
        <ul className="menu-sheet__links">
          {[{ to: "/", label: "Home" }, ...nav].map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} end onClick={onClose}>
                {item.label}
                <Icon name="arrow" />
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="menu-sheet__foot">
        <Link className="btn btn--coral btn--block" to="/book" onClick={onClose}>
          Request an appointment
        </Link>
        <a className="btn btn--outline btn--block" href={site.phoneHref}>
          <Icon name="phone" /> Call {site.phone}
        </a>
      </div>
    </dialog>
  );
}

function Header() {
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [raised, setRaised] = useState(false);
  const toggle = useRef(null);

  useEffect(() => {
    const onScroll = () => setRaised(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => setMenuOpen(false), [pathname]);

  // The native dialog returns focus to the toggle on Escape or the close button. After a
  // navigation the route handler moves focus to <main> instead, so nothing is forced here.
  const closeMenu = () => setMenuOpen(false);

  return (
    <header className={`site-header${raised ? " is-raised" : ""}`}>
      <div className="site-header__inner">
        <Logo />
        <nav className="site-header__nav" aria-label="Primary">
          <ul>
            {nav.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to}>{item.label}</NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="site-header__end">
          <a className="site-header__phone" href={site.phoneHref}>
            <Icon name="phone" size={18} />
            <span>{site.phone}</span>
          </a>
          <Link to="/book" className="btn btn--coral btn--small site-header__book">
            Book a visit
          </Link>
          <button
            ref={toggle}
            type="button"
            className="icon-button site-header__toggle"
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          >
            <Icon name="menu" size={22} />
            <span className="visually-hidden">Open menu</span>
          </button>
        </div>
      </div>
      <MobileMenu open={menuOpen} onClose={closeMenu} />
    </header>
  );
}

function Footer() {
  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <div className="site-footer__brand">
          <Logo />
          <p>{site.tagline}</p>
          <Link to="/book" className="btn btn--aqua btn--small">
            Request an appointment
          </Link>
        </div>
        <div className="site-footer__col">
          <h2>Visit</h2>
          <address>
            {site.address.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </address>
          <a href={site.phoneHref}>{site.phone}</a>
          <a href={`mailto:${site.email}`}>{site.email}</a>
        </div>
        <div className="site-footer__col">
          <h2>Opening hours</h2>
          <dl className="hours-list">
            {hours.map((row) => (
              <div key={row.days}>
                <dt>{row.days}</dt>
                <dd>{row.time}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="site-footer__col">
          <h2>Explore</h2>
          <ul>
            {nav.map((item) => (
              <li key={item.to}>
                <Link to={item.to}>{item.label}</Link>
              </li>
            ))}
            <li>
              <Link to="/book">Book a visit</Link>
            </li>
          </ul>
        </div>
      </div>
      <div className="site-footer__base">
        <p>{site.sampleNotice}</p>
        <p>In a medical emergency, such as swelling that affects breathing or swallowing, call 911 or go to the nearest emergency room.</p>
        <p>Images are temporary placeholder artwork. Typefaces: Outfit and Atkinson Hyperlegible (SIL Open Font License 1.1).</p>
      </div>
    </footer>
  );
}

function ActionBar() {
  return (
    <div className="action-bar">
      <a href={site.phoneHref} className="btn btn--outline">
        <Icon name="phone" /> Call
      </a>
      <Link to="/book" className="btn btn--coral">
        Book a visit
      </Link>
    </div>
  );
}

export function SiteLayout({ children }) {
  const { pathname, hash } = useLocation();
  useRouteFocus(pathname, hash);
  const showBar = pathname !== "/book";
  return (
    <div className={`site${showBar ? " site--with-bar" : ""}`}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Header />
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <Footer />
      {showBar ? <ActionBar /> : null}
    </div>
  );
}
