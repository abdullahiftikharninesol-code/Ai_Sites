import React from "react";
import { Picture } from "../components/Picture.jsx";
import { PrivateDiningForm } from "../components/PrivateDiningForm.jsx";
import { images } from "../data/images.js";
import { site } from "../data/site.js";
import { privateFormats, privateSpaces } from "../data/story.js";

export default function PrivateDiningPage() {
  return (
    <>
      <section className="page-hero" aria-labelledby="private-title">
        <Picture image={images.privateSalon} priority className="page-hero__media" />
        <div className="page-hero__veil" aria-hidden="true" />
        <div className="page-hero__content">
          <p className="label">Private dining</p>
          <h1 id="private-title" className="display-1">
            Long tables, <em>late evenings.</em>
          </h1>
          <a href="#enquire" className="btn btn--gold">
            Send an enquiry
          </a>
        </div>
      </section>

      <section className="section spaces" aria-labelledby="spaces-title">
        <h2 id="spaces-title" className="visually-hidden">
          Our spaces
        </h2>
        {privateSpaces.map((space, index) => (
          <article key={space.name} className="space">
            <span className="space__index" aria-hidden="true">
              0{index + 1}
            </span>
            <h3 className="display-3">{space.name}</h3>
            <p className="space__seats">{space.seats}</p>
            <p>{space.detail}</p>
            <p className="label">{space.minimum}</p>
          </article>
        ))}
      </section>

      <section className="formats interlude" aria-labelledby="formats-title">
        <h2 id="formats-title" className="display-2">
          Three ways <em>to gather</em>
        </h2>
        <ol>
          {privateFormats.map((format) => (
            <li key={format.title}>
              <h3 className="display-4">{format.title}</h3>
              <p>{format.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="section enquire" id="enquire" aria-labelledby="enquire-title">
        <div className="enquire__intro">
          <p className="label">Enquiries</p>
          <h2 id="enquire-title" className="display-2">
            Plan your <em>evening</em>
          </h2>
          <p>Tell us a little about the occasion and we will come back with dates, menus and a proposal. Every event is planned with our events team and chef.</p>
          <p>
            Prefer to talk? Call <a href={site.phoneHref}>{site.phone}</a>.
          </p>
        </div>
        <PrivateDiningForm />
      </section>
    </>
  );
}
