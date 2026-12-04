import React from "react";
import { Link } from "react-router-dom";
import { ReservationForm } from "../components/ReservationForm.jsx";
import { tasting } from "../data/menu.js";
import { site } from "../data/site.js";

const POLICIES = [
  ["Booking window", site.bookingWindow],
  ["The menu", `${tasting.price} ${tasting.priceNote}. Pairings are chosen at the table.`],
  ["Dietary needs", "Tell us in your request; we need 48 hours' notice to adapt the menu."],
  ["Cancellations", "Please give 48 hours' notice. Late cancellations may incur $50 per guest."],
  ["Dress", site.dressCode],
];

// Intro, form and policies are separate grid items so the form follows the intro on phones.
export default function ReservationsPage() {
  return (
    <section className="reservations" aria-labelledby="reservations-title">
      <header className="reservations__intro">
        <p className="label">Reservations</p>
        <h1 id="reservations-title" className="display-2">
          Request <em>a table</em>
        </h1>
        <p className="lede">Choose a date, a time and tell us about your party. We confirm every table personally by email.</p>
      </header>
      <div className="reservations__form">
        <ReservationForm />
      </div>
      <aside className="reservations__details" aria-label="Before you book">
        <dl className="policies">
          {POLICIES.map(([term, text]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <p className="reservations__alt">
          Seven or more guests? See <Link to="/private-dining">private dining</Link> or call <a href={site.phoneHref}>{site.phone}</a>.
        </p>
      </aside>
    </section>
  );
}
