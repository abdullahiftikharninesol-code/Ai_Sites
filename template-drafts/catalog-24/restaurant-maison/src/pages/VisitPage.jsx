import React, { useState } from "react";
import { Link } from "react-router-dom";
import { Accordion } from "../components/Accordion.jsx";
import { Icon } from "../components/Icon.jsx";
import { hours, site } from "../data/site.js";
import { visitFaq } from "../data/story.js";

const GETTING_HERE = [
  ["On foot", "Ten minutes along the river path from Central Station, past the old swing bridge."],
  ["By car", "Evening parking on Harrow Lane and at the Wharf car park, two minutes away."],
  ["Access", "Step-free entrance and an accessible restroom on the ground floor."],
];

function StreetMap() {
  return (
    <svg className="street-map" viewBox="0 0 600 440" role="img" aria-labelledby="map-title map-desc">
      <title id="map-title">Illustrative map</title>
      <desc id="map-desc">Maison Sorrel sits on Harrow Lane beside the river, a short walk from Central Station.</desc>
      <path d="M-10 330 C 120 300, 210 380, 330 340 S 520 250, 610 290" className="street-map__river" />
      <path d="M40 0 L 120 440 M 0 120 L 600 80 M 0 230 L 600 200 M 300 0 L 260 440 M 480 0 L 520 440" className="street-map__road" />
      <path d="M150 230 L 420 210" className="street-map__lane" />
      <circle cx="80" cy="118" r="7" className="street-map__station" />
      <text x="96" y="106" className="street-map__text">Central Station</text>
      <text x="168" y="250" className="street-map__text street-map__text--lane">Harrow Lane</text>
      <text x="420" y="292" className="street-map__text">River</text>
      <g transform="translate(330 214)">
        <circle r="30" className="street-map__halo" />
        <circle r="9" className="street-map__pin" />
      </g>
      <text x="360" y="186" className="street-map__label">Maison Sorrel</text>
    </svg>
  );
}

export default function VisitPage() {
  const [copied, setCopied] = useState(false);
  const address = `${site.name}, ${site.address.join(", ")}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <>
      <section className="visit-hero" aria-labelledby="visit-title">
        <div className="visit-hero__copy">
          <p className="label">Visit</p>
          <h1 id="visit-title" className="display-1">
            27 Harrow <em>Lane</em>
          </h1>
          <address className="lede">
            {site.address.join(", ")}
          </address>
          <div className="actions">
            <button type="button" className="btn btn--ghost" onClick={copy}>
              <Icon name={copied ? "check" : "copy"} /> {copied ? "Address copied" : "Copy address"}
            </button>
            <Link to="/reservations" className="btn btn--gold">
              Request a table
            </Link>
          </div>
          <p className="visually-hidden" role="status">
            {copied ? "Address copied to clipboard" : ""}
          </p>
        </div>
        <StreetMap />
      </section>

      <section className="section visit-grid" aria-label="Opening hours and contact">
        <div>
          <h2 className="label">Opening hours</h2>
          <table className="hours">
            <caption className="visually-hidden">Opening hours</caption>
            <tbody>
              {hours.map((row) => (
                <tr key={row.days}>
                  <th scope="row">{row.days}</th>
                  <td>{row.time}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h2 className="label">Getting here</h2>
          <dl className="policies">
            {GETTING_HERE.map(([term, text]) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div>
          <h2 className="label">Contact</h2>
          <p>
            <a href={site.phoneHref}>{site.phone}</a>
            <br />
            <a href={`mailto:${site.email}`}>{site.email}</a>
          </p>
          <h2 className="label">Dress</h2>
          <p>{site.dressCode}</p>
        </div>
      </section>

      <section className="section section--smoke faq" aria-labelledby="faq-title">
        <h2 id="faq-title" className="display-2">
          Good <em>to know</em>
        </h2>
        <Accordion items={visitFaq} />
      </section>
    </>
  );
}
