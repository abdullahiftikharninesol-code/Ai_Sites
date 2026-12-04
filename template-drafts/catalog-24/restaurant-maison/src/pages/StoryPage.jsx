import React from "react";
import { Link } from "react-router-dom";
import { Gallery } from "../components/Gallery.jsx";
import { Icon } from "../components/Icon.jsx";
import { Picture } from "../components/Picture.jsx";
import { galleryImages, images } from "../data/images.js";
import { chef, producers, timeline, values } from "../data/story.js";

export default function StoryPage() {
  return (
    <>
      <section className="story-hero" aria-labelledby="story-title">
        <p className="label">Our story</p>
        <h1 id="story-title" className="display-1">
          A kitchen led by the seasons, <em>and by patience.</em>
        </h1>
        <div className="story-hero__intro">
          <p className="dropcap">
            Maison Sorrel began as a supper club for twelve, cooked in a borrowed kitchen with a single menu card on each plate. A decade later there are twenty-four seats, a garden of our own and the same conviction: that the best cooking starts long before service, with the people who grow, catch and raise what we serve.
          </p>
          <p>We are a small team. Most of us have been here for years, and all of us still write the menu together on Monday mornings.</p>
        </div>
      </section>

      <figure className="story-panorama">
        <Picture image={images.diningRoom} sizes="100vw" />
        <figcaption>The dining room, a former boathouse on Harrow Lane.</figcaption>
      </figure>

      <section className="section chef-profile" aria-labelledby="chef-name">
        <Picture image={images.kitchen} sizes="(min-width: 960px) 36vw, 100vw" className="chef-profile__image" />
        <div>
          <p className="label">{chef.role}</p>
          <h2 id="chef-name" className="display-2">
            {chef.name}
          </h2>
          <blockquote className="chef__quote">
            <p>“{chef.quote}”</p>
          </blockquote>
          <p>{chef.bio}</p>
          <p>Our sommelier, Tomás Reyes, joined in 2018 and looks after a cellar of four hundred wines and the kitchen's own alcohol-free pairing.</p>
        </div>
      </section>

      <section className="section section--smoke" aria-labelledby="timeline-title">
        <h2 id="timeline-title" className="display-3">
          Ten years on Harrow Lane
        </h2>
        <ol className="timeline">
          {timeline.map((item) => (
            <li key={item.year}>
              <span className="timeline__year">{item.year}</span>
              <h3 className="display-4">{item.title}</h3>
              <p>{item.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="values interlude" aria-labelledby="values-title">
        <h2 id="values-title" className="label">
          What we hold to
        </h2>
        <ul>
          {values.map((item) => (
            <li key={item.numeral}>
              <span className="values__numeral" aria-hidden="true">
                {item.numeral}
              </span>
              <h3 className="display-4">{item.title}</h3>
              <p>{item.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="section producers" aria-labelledby="producers-title">
        <div>
          <p className="label">Within forty miles</p>
          <h2 id="producers-title" className="display-2">
            Our <em>producers</em>
          </h2>
        </div>
        <ul>
          {producers.map((item) => (
            <li key={item.name}>
              <span>{item.name}</span>
              <span>{item.detail}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="section" aria-labelledby="story-gallery">
        <header className="section-head section-head--row">
          <h2 id="story-gallery" className="display-2">
            In <em>pictures</em>
          </h2>
          <Link to="/reservations" className="text-link">
            Request a table <Icon name="arrow" />
          </Link>
        </header>
        <Gallery items={galleryImages} variant="grid" label="Maison Sorrel in pictures" />
      </section>
    </>
  );
}
