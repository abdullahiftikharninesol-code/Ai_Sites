import React from "react";
import { Link } from "react-router-dom";
import { CourseProgression } from "../components/CourseProgression.jsx";
import { Gallery } from "../components/Gallery.jsx";
import { Icon } from "../components/Icon.jsx";
import { Picture } from "../components/Picture.jsx";
import { galleryImages, images } from "../data/images.js";
import { pairings, tasting } from "../data/menu.js";
import { hours, press, site } from "../data/site.js";
import { chef } from "../data/story.js";

export default function HomePage() {
  return (
    <>
      <section className="home-hero" aria-labelledby="home-title">
        <Picture image={images.hero} priority className="home-hero__media" />
        <div className="home-hero__veil" aria-hidden="true" />
        <div className="home-hero__content">
          <p className="label home-hero__kicker">Seasonal tasting menu · Riverside Quarter</p>
          <h1 id="home-title" className="home-hero__title">
            Maison <em>Sorrel</em>
          </h1>
          <p className="home-hero__lede">{site.tagline}</p>
          <div className="actions home-hero__actions">
            <Link to="/reservations" className="btn btn--gold">
              Reserve a table
            </Link>
            <Link to="/menus" className="btn btn--ghost">
              View the menus
            </Link>
          </div>
        </div>
        <ul className="home-hero__facts" aria-label="At a glance">
          <li>Dinner Wednesday – Saturday</li>
          <li>Long lunch on Sunday</li>
          <li>Six courses · {tasting.price}</li>
        </ul>
      </section>

      <section className="philosophy section" aria-labelledby="philosophy-title">
        <h2 className="label" id="philosophy-title">
          Philosophy
        </h2>
        <p className="philosophy__text">
          Twenty-four seats, one menu and a kitchen that follows the tide tables. We cook what the boats and the garden bring in, <em>and then we take our time with it.</em>
        </p>
        <span className="rule" aria-hidden="true" />
      </section>

      <section className="tasting section section--smoke" aria-labelledby="tasting-title">
        <header className="section-head">
          <p className="label">{tasting.season}</p>
          <h2 id="tasting-title" className="display-2">
            Six courses, <em>one evening.</em>
          </h2>
          <p>
            {tasting.price} {tasting.priceNote} · Wine pairing from {pairings[0].price} · Garden pairing {pairings[2].price}
          </p>
        </header>
        <CourseProgression />
        <Link to="/menus" className="text-link">
          The full menu and dietary options <Icon name="arrow" />
        </Link>
      </section>

      <section className="chef interlude" aria-labelledby="chef-title">
        <Picture image={images.kitchen} sizes="(min-width: 960px) 42vw, 100vw" className="chef__image" />
        <div className="chef__copy">
          <h2 className="label" id="chef-title">
            The kitchen
          </h2>
          <blockquote className="chef__quote">
            <p>“{chef.quote}”</p>
          </blockquote>
          <p className="chef__by">
            {chef.name} <span>{chef.role}</span>
          </p>
          <p>{chef.bio}</p>
          <Link to="/story" className="text-link">
            Our story <Icon name="arrow" />
          </Link>
        </div>
      </section>

      <section className="wine section" aria-labelledby="wine-title">
        <div className="wine__copy">
          <p className="label">The cellar</p>
          <h2 id="wine-title" className="display-2">
            A pairing for <em>every course.</em>
          </h2>
          <p>Four hundred bins, chosen for the table rather than the trophy shelf, and an alcohol-free pairing made in our own kitchen.</p>
          <dl className="wine__list">
            {pairings.map((pairing) => (
              <div key={pairing.name}>
                <dt>{pairing.name}</dt>
                <dd>{pairing.price}</dd>
              </div>
            ))}
          </dl>
          <Link to="/menus?menu=wine" className="text-link">
            See the pairings <Icon name="arrow" />
          </Link>
        </div>
        <Picture image={images.wine} sizes="(min-width: 960px) 36vw, 100vw" className="wine__image" />
      </section>

      <section className="salon-band" aria-labelledby="salon-title">
        <Picture image={images.privateSalon} className="salon-band__media" />
        <div className="salon-band__card">
          <p className="label">Private dining</p>
          <h2 id="salon-title" className="display-3">
            The Salon
          </h2>
          <p>One long table for up to eighteen guests, with its own entrance, sommelier and menu.</p>
          <Link to="/private-dining" className="btn btn--ghost">
            Plan an evening
          </Link>
        </div>
      </section>

      <section className="section" aria-labelledby="gallery-title">
        <header className="section-head section-head--row">
          <h2 id="gallery-title" className="display-2">
            An evening <em>at Maison</em>
          </h2>
          <p>Select an image to view it larger.</p>
        </header>
        <Gallery items={galleryImages.slice(0, 5)} label="Evening at Maison" />
      </section>

      <section className="press interlude" aria-label="Press">
        <ul>
          {press.map((item) => (
            <li key={item.source}>
              <blockquote>
                <p>“{item.quote}”</p>
              </blockquote>
              <p className="label">{item.source}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="visit-strip section" aria-labelledby="visit-title">
        <h2 id="visit-title" className="display-3">
          Visit
        </h2>
        <address>
          {site.address.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </address>
        <ul>
          {hours.map((row) => (
            <li key={row.days}>
              <span>{row.days}</span> {row.time}
            </li>
          ))}
        </ul>
        <p>{site.dressCode}</p>
        <Link to="/visit" className="text-link">
          Getting here <Icon name="arrow" />
        </Link>
      </section>
    </>
  );
}
