import React, { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { hours, primaryNav, secondaryNav, site } from "../data/site.js";
import { Icon } from "./Icon.jsx";

// Routes whose first section is a full-bleed image: the header starts transparent there.
const IMAGE_HERO_ROUTES = ["/", "/private-dining"];

export function Wordmark({ className = "" }) {
  return (
    <Link to="/" className={`wordmark ${className}`.trim()} aria-label={`${site.name}, home`}>
      <span>Maison</span> <em>Sorrel</em>
    </Link>
  );
}

function useScrollManagement(pathname, hash) {
  useEffect(() => {
    if (hash) {
      document.getElementById(hash.slice(1))?.scrollIntoView();
      return;
    }
    window.scrollTo(0, 0);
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
    <dialog ref={dialog} className="menu-overlay" aria-label="Site menu" onClose={onClose}>
      <div className="menu-overlay__top">
        <span className="wordmark" aria-hidden="true">
          <span>Maison</span> <em>Sorrel</em>
        </span>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close menu">
          <Icon name="close" size={22} />
        </button>
      </div>
      <nav aria-label="Mobile">
        <ul className="menu-overlay__links">
          {[{ to: "/", label: "Home" }, ...primaryNav, ...secondaryNav].map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} end onClick={onClose}>
                {item.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="menu-overlay__foot">
        <Link className="btn btn--gold" to="/reservations" onClick={onClose}>
          Reserve a table
        </Link>
        <a href={site.phoneHref}>{site.phone}</a>
      </div>
    </dialog>
  );
}

function Header() {
  const { pathname } = useLocation();
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const toggle = useRef(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 32);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => setMenuOpen(false), [pathname]);

  const closeMenu = () => {
    setMenuOpen(false);
    toggle.current?.focus();
  };
  const transparent = !scrolled && IMAGE_HERO_ROUTES.includes(pathname);

  return (
    <header className={`site-header${transparent ? " site-header--clear" : ""}`}>
      <nav className="site-header__nav" aria-label="Primary">
        <ul>
          {primaryNav.map((item) => (
            <li key={item.to}>
              <NavLink to={item.to}>{item.label}</NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <Wordmark className="site-header__mark" />
      <div className="site-header__end">
        {secondaryNav.map((item) => (
          <NavLink key={item.to} to={item.to} className="site-header__link">
            {item.label}
          </NavLink>
        ))}
        <Link to="/reservations" className="btn btn--gold btn--compact">
          Reserve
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
      <MobileMenu open={menuOpen} onClose={closeMenu} />
    </header>
  );
}

function Footer() {
  return (
    <footer className="site-footer">
      <div className="site-footer__lead">
        <Wordmark />
        <p>{site.tagline}</p>
        <Link to="/reservations" className="text-link">
          Request a table <Icon name="arrow" />
        </Link>
      </div>
      <div className="site-footer__cols">
        <div>
          <h2 className="label">Find us</h2>
          <address>
            {site.address.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </address>
          <Link to="/visit">Getting here</Link>
        </div>
        <div>
          <h2 className="label">Hours</h2>
          <ul>
            {hours.map((row) => (
              <li key={row.days}>
                <span>{row.days}</span>
                <span>{row.time}</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h2 className="label">Contact</h2>
          <a href={site.phoneHref}>{site.phone}</a>
          <a href={`mailto:${site.email}`}>{site.email}</a>
          <Link to="/private-dining">Private dining</Link>
        </div>
      </div>
      <div className="site-footer__base">
        <span>© 2026 {site.name}</span>
        <span>Imagery: temporary placeholders · Typefaces: Cormorant Garamond and Hanken Grotesk (SIL OFL 1.1)</span>
      </div>
    </footer>
  );
}

function ReserveBar() {
  return (
    <div className="reserve-bar">
      <a href={site.phoneHref} className="reserve-bar__call">
        <Icon name="phone" />
        <span>Call</span>
      </a>
      <Link to="/reservations" className="btn btn--gold">
        Reserve a table
      </Link>
    </div>
  );
}

export function SiteLayout({ children }) {
  const { pathname, hash } = useLocation();
  useScrollManagement(pathname, hash);
  const showBar = pathname !== "/reservations";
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
      {showBar ? <ReserveBar /> : null}
    </div>
  );
}
