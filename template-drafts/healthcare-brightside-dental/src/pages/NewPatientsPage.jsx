import React from "react";
import { Link } from "react-router-dom";
import { Accordion } from "../components/Accordion.jsx";
import { Checklist } from "../components/Checklist.jsx";
import { Gallery } from "../components/Gallery.jsx";
import { Icon } from "../components/Icon.jsx";
import { NewPatientForm } from "../components/NewPatientForm.jsx";
import { Picture } from "../components/Picture.jsx";
import { images, practiceTour } from "../data/images.js";
import { firstVisit, guidance, newPatientFaqs } from "../data/patients.js";
import { site } from "../data/site.js";

const GUIDANCE_ICONS = ["heart", "sparkle", "shield"];

export default function NewPatientsPage() {
  return (
    <>
      <section className="page-hero" aria-labelledby="new-patients-title">
        <div className="page-hero__inner">
          <div className="page-hero__copy">
            <p className="eyebrow">New patients</p>
            <h1 id="new-patients-title" className="heading-1">Welcome. Here's what to expect.</h1>
            <p className="lede">Whether it has been six months or six years since your last check-up, your first visit is relaxed, unhurried and free of judgment.</p>
            <div className="page-hero__actions">
              <Link to="/book?treatment=checkup" className="btn btn--coral">
                Request a first visit <Icon name="arrow" />
              </Link>
              <a href="#checklist-title" className="btn btn--outline">What to bring</a>
            </div>
          </div>
          <Picture image={images.consultation} priority sizes="(min-width: 960px) 40vw, 100vw" className="page-hero__image" />
        </div>
      </section>

      <section className="section" aria-labelledby="guide-title">
        <header className="section-head">
          <p className="eyebrow">First-visit guide</p>
          <h2 id="guide-title" className="heading-2">From request to plan, step by step</h2>
        </header>
        <ol className="timeline">
          {firstVisit.map((step, index) => (
            <li key={step.title} className="timeline__item">
              <span className="timeline__marker" aria-hidden="true">{index + 1}</span>
              <div>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
                <p className="timeline__time"><Icon name="clock" size={16} /> {step.time}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="band band--sand" aria-labelledby="checklist-title">
        <div className="band__inner prep">
          <div className="prep__intro">
            <p className="eyebrow">Preparation checklist</p>
            <h2 id="checklist-title" className="heading-2">What to bring</h2>
            <p>Tick things off as you get ready. Nothing is saved or sent; the list is just for you.</p>
          </div>
          <Checklist />
        </div>
      </section>

      <section className="section" aria-labelledby="guidance-title">
        <header className="section-head">
          <p className="eyebrow">Patient guidance</p>
          <h2 id="guidance-title" className="heading-2">Care that fits you</h2>
        </header>
        <ul className="guidance">
          {guidance.map((item, index) => (
            <li key={item.title}>
              <span className="guidance__icon" aria-hidden="true">
                <Icon name={GUIDANCE_ICONS[index]} size={24} />
              </span>
              <h3>{item.title}</h3>
              <p>{item.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="section section--tight" aria-labelledby="tour-title">
        <header className="section-head section-head--split">
          <div>
            <p className="eyebrow">Practice tour</p>
            <h2 id="tour-title" className="heading-2">Take a look around</h2>
          </div>
          <p className="section-head__aside">Select an image to view it larger.</p>
        </header>
        <Gallery items={practiceTour} label="Practice tour" />
      </section>

      <section className="section faq-section" aria-labelledby="np-faq-title">
        <div className="faq-section__intro">
          <p className="eyebrow">Common questions</p>
          <h2 id="np-faq-title" className="heading-2">Before your first visit</h2>
          <p>
            Can't find your answer? Call <a href={site.phoneHref}>{site.phone}</a> or send us a question below.
          </p>
        </div>
        <Accordion items={newPatientFaqs} />
      </section>

      <section className="section section--tight ask" aria-labelledby="ask-title">
        <div className="ask__intro">
          <p className="eyebrow">Get in touch</p>
          <h2 id="ask-title" className="heading-2">Not ready to book yet?</h2>
          <p>Send us a question and we'll reply {site.responseTime}. This form is a demo: nothing is stored or sent.</p>
        </div>
        <NewPatientForm />
      </section>
    </>
  );
}
