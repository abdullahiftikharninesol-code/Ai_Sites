import React from "react";
import { Link } from "react-router-dom";
import { Icon } from "../components/Icon.jsx";
import { Picture } from "../components/Picture.jsx";
import { QuickBook } from "../components/QuickBook.jsx";
import { images } from "../data/images.js";
import { firstVisit, testimonials } from "../data/patients.js";
import { commitments, hours, memberships, site } from "../data/site.js";
import { team } from "../data/team.js";
import { categories, formatPrice, treatments } from "../data/treatments.js";

const CATEGORY_ICONS = { general: "tooth", cosmetic: "sparkle", orthodontic: "align", emergency: "alert" };

function StreetMap() {
  return (
    <svg className="street-map" viewBox="0 0 640 420" role="img" aria-labelledby="map-title map-desc">
      <title id="map-title">Illustrative map of Harbour Row</title>
      <desc id="map-desc">Brightside Dental sits on Harbour Row, a short walk from the bus stop, with parking behind the building.</desc>
      <rect width="640" height="420" rx="28" className="street-map__ground" />
      <path d="M-20 330 C 160 290, 300 370, 660 300" className="street-map__water" />
      <path d="M0 180 H640" className="street-map__road" />
      <path d="M200 0 V420" className="street-map__road street-map__road--minor" />
      <path d="M470 0 V420" className="street-map__road street-map__road--minor" />
      <rect x="230" y="70" width="210" height="80" rx="16" className="street-map__block" />
      <rect x="500" y="60" width="110" height="90" rx="16" className="street-map__block" />
      <rect x="30" y="60" width="140" height="90" rx="16" className="street-map__block" />
      <rect x="250" y="40" width="80" height="26" rx="8" className="street-map__parking" />
      <text x="290" y="58" className="street-map__small" textAnchor="middle">P</text>
      <circle cx="120" cy="200" r="10" className="street-map__stop" />
      <text x="120" y="232" className="street-map__small" textAnchor="middle">Bus stop</text>
      <text x="560" y="206" className="street-map__small" textAnchor="middle">Harbour Row</text>
      <g transform="translate(335 128)">
        <circle r="34" className="street-map__halo" />
        <path d="M0 26 C-14 10 -20 0 -20 -10 A20 20 0 0 1 20 -10 C20 0 14 10 0 26Z" className="street-map__pin" />
        <circle cy="-10" r="7" fill="#ffffff" />
      </g>
      <text x="335" y="236" className="street-map__label" textAnchor="middle">Brightside Dental</text>
    </svg>
  );
}

export default function HomePage() {
  const featured = testimonials[0];
  return (
    <>
      <section className="home-hero" aria-labelledby="home-title">
        <div className="home-hero__inner">
          <div className="home-hero__copy">
            <p className="eyebrow eyebrow--light">Family dental practice · Harbour Row</p>
            <h1 id="home-title" className="home-hero__title">
              Dentistry that feels like a <span className="smile-underline">fresh start</span>.
            </h1>
            <p className="home-hero__lede">Clear prices, gentle care and appointments that run on time, for every age from first tooth onwards.</p>
            <div className="home-hero__actions">
              <Link to="/book" className="btn btn--coral">
                Request an appointment <Icon name="arrow" />
              </Link>
              <a href={site.phoneHref} className="btn btn--on-dark">
                <Icon name="phone" /> {site.phone}
              </a>
            </div>
            <ul className="home-hero__points" aria-label="Why patients choose us">
              <li><Icon name="check" size={18} /> New patients welcome</li>
              <li><Icon name="check" size={18} /> Evening and Saturday appointments</li>
              <li><Icon name="check" size={18} /> Emergency slots every weekday</li>
            </ul>
          </div>
          <div className="home-hero__visual">
            <Picture image={images.hero} priority sizes="(min-width: 960px) 34vw, 80vw" className="home-hero__image" />
            <p className="home-hero__badge">
              <span className="home-hero__badge-value">Evening visits</span>
              <span>Mon – Thu until 6:30 pm</span>
            </p>
          </div>
        </div>
      </section>

      <div className="hero-booking">
        <QuickBook />
      </div>

      <section className="trust section" aria-labelledby="trust-title">
        <h2 id="trust-title" className="visually-hidden">Our commitments</h2>
        <ul className="trust__facts">
          {commitments.map((item) => (
            <li key={item.label}>
              <span className="trust__value">{item.value}</span>
              <span className="trust__label">{item.label}</span>
            </li>
          ))}
        </ul>
        <div className="trust__memberships">
          <p className="trust__note">
            <Icon name="shield" size={18} /> Registrations and memberships
          </p>
          <ul>
            {memberships.map((item) => (
              <li key={item} className="placeholder-badge">
                <span>{item}</span>
                <span className="placeholder-badge__hint">Add your verified details</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section treatments-overview" aria-labelledby="treatments-title">
        <header className="section-head section-head--split">
          <div>
            <p className="eyebrow">Treatments</p>
            <h2 id="treatments-title" className="heading-2">Everything your smile needs, under one roof</h2>
          </div>
          <Link to="/treatments" className="text-link">
            Browse all {treatments.length} treatments <Icon name="arrow" />
          </Link>
        </header>
        <ul className="category-grid">
          {categories.map((category) => {
            const items = treatments.filter((treatment) => treatment.category === category.id);
            const lowest = Math.min(...items.map((item) => item.from));
            return (
              <li key={category.id} className={`category category--${category.id}`}>
                <span className="category__icon" aria-hidden="true">
                  <Icon name={CATEGORY_ICONS[category.id]} size={26} />
                </span>
                <h3 className="category__title">{category.label}</h3>
                <p className="category__blurb">{category.blurb}</p>
                <ul className="category__items">
                  {items.slice(0, 3).map((item) => (
                    <li key={item.id}>{item.name}</li>
                  ))}
                </ul>
                <p className="category__price">From {formatPrice(lowest)}*</p>
                <Link to={`/treatments?category=${category.id}`} className="category__link">
                  See {category.label.toLowerCase()} treatments <Icon name="arrow" size={18} />
                </Link>
              </li>
            );
          })}
        </ul>
        <p className="fine-print">*Illustrative sample prices. Your written estimate confirms the cost before treatment.</p>
      </section>

      <section className="first-visit band band--sand" aria-labelledby="first-visit-title">
        <div className="band__inner">
          <header className="section-head">
            <p className="eyebrow">Your first visit</p>
            <h2 id="first-visit-title" className="heading-2">Four simple steps, no surprises</h2>
          </header>
          <ol className="steps">
            {firstVisit.map((step, index) => (
              <li key={step.title} className="steps__item">
                <span className="steps__number" aria-hidden="true">{index + 1}</span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
                <p className="steps__time"><Icon name="clock" size={16} /> {step.time}</p>
              </li>
            ))}
          </ol>
          <Link to="/new-patients" className="btn btn--teal">
            The new patient guide <Icon name="arrow" />
          </Link>
        </div>
      </section>

      <section className="section team-intro" aria-labelledby="team-title">
        <header className="section-head section-head--split">
          <div>
            <p className="eyebrow">Our team</p>
            <h2 id="team-title" className="heading-2">People who take the time to explain</h2>
          </div>
          <Link to="/team" className="text-link">
            Meet the whole team <Icon name="arrow" />
          </Link>
        </header>
        <ul className="people">
          {team.slice(0, 3).map((person) => (
            <li key={person.id} className="person">
              <Picture image={person.portrait} sizes="(min-width: 960px) 26vw, (min-width: 640px) 45vw, 90vw" className="person__image" />
              <div className="person__body">
                <h3>
                  <Link to={`/team?person=${person.id}`} className="person__link">{person.name}</Link>
                </h3>
                <p className="person__role">{person.role}</p>
                <p>{person.short}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="testimonials band band--teal" aria-labelledby="reviews-title">
        <div className="band__inner">
          <header className="section-head">
            <p className="eyebrow eyebrow--light">Patient stories</p>
            <h2 id="reviews-title" className="heading-2">What patients tell us</h2>
            <p className="sample-flag">Sample testimonials written for this template. Replace with genuine reviews used with permission.</p>
          </header>
          <div className="testimonials__grid">
            <figure className="quote quote--featured">
              <blockquote>
                <p>“{featured.quote}”</p>
              </blockquote>
              <figcaption>
                <span>{featured.name}</span> {featured.detail}
              </figcaption>
            </figure>
            {testimonials.slice(1).map((item) => (
              <figure key={item.name} className="quote">
                <blockquote>
                  <p>“{item.quote}”</p>
                </blockquote>
                <figcaption>
                  <span>{item.name}</span> {item.detail}
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      </section>

      <section className="section location" aria-labelledby="location-title">
        <div className="location__map">
          <StreetMap />
        </div>
        <div className="location__info">
          <p className="eyebrow">Find us</p>
          <h2 id="location-title" className="heading-2">Easy to reach, easy to park</h2>
          <address className="location__address">
            <Icon name="pin" />
            <span>
              {site.address.map((line) => (
                <span key={line}>{line}</span>
              ))}
            </span>
          </address>
          <dl className="hours-table">
            {hours.map((row) => (
              <div key={row.days}>
                <dt>{row.days}</dt>
                <dd>{row.time}</dd>
              </div>
            ))}
          </dl>
          <ul className="location__notes">
            <li>{site.parking}</li>
            <li>{site.transit}</li>
            <li>{site.access}</li>
          </ul>
        </div>
      </section>

      <section className="cta-panel" aria-labelledby="cta-title">
        <div className="cta-panel__inner">
          <div>
            <h2 id="cta-title" className="heading-2">Ready when you are</h2>
            <p>Send a request in two minutes and we'll call or email to confirm a time.</p>
          </div>
          <div className="cta-panel__actions">
            <Link to="/book" className="btn btn--coral">
              Request an appointment <Icon name="arrow" />
            </Link>
            <a href={site.phoneHref} className="btn btn--outline">
              <Icon name="phone" /> {site.phone}
            </a>
          </div>
        </div>
      </section>
    </>
  );
}
