import React from "react";
import { Link } from "react-router-dom";

export default function NotFoundPage() {
  return (
    <section className="page-hero page-hero--plain" aria-labelledby="not-found-title">
      <div className="page-hero__inner page-hero__inner--single">
        <p className="eyebrow">Page not found</p>
        <h1 id="not-found-title" className="heading-1">We couldn't find that page</h1>
        <p className="lede">It may have moved. These links will get you where you need to go.</p>
        <div className="page-hero__actions">
          <Link to="/" className="btn btn--teal">Go to the home page</Link>
          <Link to="/book" className="btn btn--outline">Request an appointment</Link>
        </div>
      </div>
    </section>
  );
}
