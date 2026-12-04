import React from "react";
import { Link } from "react-router-dom";
import { Icon } from "../components/Icon.jsx";
import { Picture } from "../components/Picture.jsx";
import { TreatmentFinder } from "../components/TreatmentFinder.jsx";
import { images } from "../data/images.js";
import { site } from "../data/site.js";

export default function TreatmentsPage() {
  return (
    <>
      <section className="page-hero" aria-labelledby="treatments-page-title">
        <div className="page-hero__inner">
          <div className="page-hero__copy">
            <p className="eyebrow">Treatments</p>
            <h1 id="treatments-page-title" className="heading-1">Care for every stage of your smile</h1>
            <p className="lede">From routine check-ups to straighter teeth and same-day emergency help. Filter by type, then open any treatment for what to expect, how long it takes and an illustrative price.</p>
          </div>
          <Picture image={images.treatmentRoom} priority sizes="(min-width: 960px) 40vw, 100vw" className="page-hero__image" />
        </div>
      </section>

      <section className="section" aria-labelledby="finder-title">
        <h2 id="finder-title" className="visually-hidden">Find a treatment</h2>
        <TreatmentFinder />
      </section>

      <section className="section section--tight" aria-labelledby="emergency-title">
        <div className="emergency-panel">
          <span className="emergency-panel__icon" aria-hidden="true">
            <Icon name="alert" size={28} />
          </span>
          <div>
            <h2 id="emergency-title" className="heading-3">Toothache or a broken tooth?</h2>
            <p>We hold emergency appointments every weekday morning. Call as early as you can and we'll find you a time. If swelling affects your breathing or swallowing, call 911.</p>
          </div>
          <div className="emergency-panel__actions">
            <a href={site.phoneHref} className="btn btn--coral">
              <Icon name="phone" /> Call {site.phone}
            </a>
            <Link to="/book?treatment=emergency" className="btn btn--outline">
              Request online
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
