import React from "react";
import { BookingForm } from "../components/BookingForm.jsx";
import { Icon } from "../components/Icon.jsx";
import { hours, site } from "../data/site.js";

const NEXT = [
  "Send your request; it takes about two minutes.",
  `We contact you ${site.responseTime} to agree a time.`,
  "You get a confirmation and a short questionnaire by email.",
];

export default function BookPage() {
  return (
    <section className="book" aria-labelledby="book-title">
      <div className="book__intro">
        <p className="eyebrow">Book a visit</p>
        <h1 id="book-title" className="heading-1">Request an appointment</h1>
        <p className="lede">Tell us what you need and when suits you. We'll confirm a time with you personally.</p>
      </div>
      <div className="book__form">
        <BookingForm />
      </div>
      <aside className="book__aside" aria-label="About appointment requests">
        <div className="book__card">
          <h2 className="heading-4">What happens next</h2>
          <ol className="book__next">
            {NEXT.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ol>
        </div>
        <div className="book__card book__card--coral">
          <h2 className="heading-4">
            <Icon name="alert" /> In pain today?
          </h2>
          <p>
            Call <a href={site.phoneHref}>{site.phone}</a>. Emergency slots are held every weekday morning.
          </p>
        </div>
        <div className="book__card">
          <h2 className="heading-4">Opening hours</h2>
          <dl className="hours-table hours-table--compact">
            {hours.map((row) => (
              <div key={row.days}>
                <dt>{row.days}</dt>
                <dd>{row.time}</dd>
              </div>
            ))}
          </dl>
        </div>
      </aside>
    </section>
  );
}
