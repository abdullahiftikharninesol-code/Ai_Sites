import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { preferredWhen, visitTypes } from "../data/booking.js";
import { Icon } from "./Icon.jsx";

/** Hero booking card: picks a visit type and preferred time, then continues to the full request form. */
export function QuickBook() {
  const navigate = useNavigate();
  const [visit, setVisit] = useState("checkup");
  const [when, setWhen] = useState("soonest");

  const submit = (event) => {
    event.preventDefault();
    navigate(`/book?treatment=${visit}&when=${when}`);
  };

  return (
    <form className="quick-book" onSubmit={submit} aria-labelledby="quick-book-title">
      <div className="quick-book__head">
        <h2 id="quick-book-title">Request an appointment</h2>
        <p>Takes about two minutes. We confirm by phone or email.</p>
      </div>
      <div className="quick-book__field">
        <label htmlFor="quick-visit">What do you need?</label>
        <select id="quick-visit" value={visit} onChange={(event) => setVisit(event.target.value)}>
          {visitTypes.map((type) => (
            <option key={type.value} value={type.value}>
              {type.label}
            </option>
          ))}
        </select>
      </div>
      <div className="quick-book__field">
        <label htmlFor="quick-when">When suits you?</label>
        <select id="quick-when" value={when} onChange={(event) => setWhen(event.target.value)}>
          {preferredWhen.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      <button type="submit" className="btn btn--coral quick-book__submit">
        Continue <Icon name="arrow" />
      </button>
    </form>
  );
}
