import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { site } from "../data/site.js";
import { describedBy, focusFirstError, isEmail, isPhone } from "../lib/forms.js";
import { ChoiceGroup, Field } from "./Field.jsx";
import { Icon } from "./Icon.jsx";

const TOPICS = ["Registering as a new patient", "Transferring records from another dentist", "Help for a nervous patient", "Bringing my children", "Something else"];
const MAX = 400;
const ORDER = ["name", "email", "phone", "topic", "consent"];
const EMPTY = { name: "", email: "", phone: "", topic: "", contact: "email", message: "", consent: false };

/** Single-step question form for new patients; shows a request-received state, nothing is sent. */
export function NewPatientForm() {
  const [data, setData] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [sent, setSent] = useState(false);
  const heading = useRef(null);

  useEffect(() => {
    if (sent) heading.current?.focus();
  }, [sent]);

  const set = (key) => (value) => {
    setData((current) => ({ ...current, [key]: value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  };
  const input = (key) => (event) => set(key)(event.target.type === "checkbox" ? event.target.checked : event.target.value);

  const submit = (event) => {
    event.preventDefault();
    const found = {};
    if (data.name.trim().length < 2) found.name = "Enter your full name.";
    if (!isEmail(data.email)) found.email = "Enter an email address, like name@example.com.";
    if (data.phone.trim() && !isPhone(data.phone)) found.phone = "Enter a phone number using digits, spaces or +.";
    if (!data.topic) found.topic = "Choose what you would like help with.";
    if (data.message.length > MAX) found.message = `Keep your message under ${MAX} characters.`;
    if (!data.consent) found.consent = "Please confirm we may contact you about your question.";
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError(found, ORDER);
    setSent(true);
  };

  if (sent)
    return (
      <div className="booking booking--done booking--compact" role="status">
        <span className="booking__seal" aria-hidden="true">
          <Icon name="check" size={26} />
        </span>
        <h3 ref={heading} tabIndex={-1} className="booking__title">
          Thanks, {data.name.trim().split(" ")[0]}. We'll be in touch.
        </h3>
        <p>
          Your question has been noted for this demo. A member of the team would reply by {data.contact === "email" ? "email" : "phone"} {site.responseTime}. This does not book an appointment.
        </p>
        <div className="booking__actions">
          <Link to="/book" className="btn btn--coral">Request an appointment</Link>
          <button type="button" className="btn btn--ghost" onClick={() => { setSent(false); setData(EMPTY); }}>Ask another question</button>
        </div>
      </div>
    );

  return (
    <form className="booking booking--compact" onSubmit={submit} noValidate aria-labelledby="new-patient-form-title">
      <h3 id="new-patient-form-title" className="booking__title">Ask us before you book</h3>
      <div className="field-row">
        <Field name="name" label="Full name" error={errors.name}>
          <input id="field-name" name="name" autoComplete="name" value={data.name} onChange={input("name")} aria-invalid={errors.name ? true : undefined} aria-describedby={describedBy("field-name", { error: errors.name })} />
        </Field>
        <Field name="email" label="Email" error={errors.email}>
          <input id="field-email" name="email" type="email" autoComplete="email" value={data.email} onChange={input("email")} aria-invalid={errors.email ? true : undefined} aria-describedby={describedBy("field-email", { error: errors.email })} />
        </Field>
      </div>
      <div className="field-row">
        <Field name="phone" label="Phone" optional error={errors.phone}>
          <input id="field-phone" name="phone" type="tel" autoComplete="tel" value={data.phone} onChange={input("phone")} aria-invalid={errors.phone ? true : undefined} aria-describedby={describedBy("field-phone", { error: errors.phone })} />
        </Field>
        <Field name="topic" label="What can we help with?" error={errors.topic}>
          <select id="field-topic" name="topic" value={data.topic} onChange={input("topic")} aria-invalid={errors.topic ? true : undefined} aria-describedby={describedBy("field-topic", { error: errors.topic })}>
            <option value="">Choose a topic</option>
            {TOPICS.map((topic) => (
              <option key={topic}>{topic}</option>
            ))}
          </select>
        </Field>
      </div>
      <ChoiceGroup name="contact" legend="Preferred reply" options={[{ value: "email", label: "Email" }, { value: "phone", label: "Phone" }]} value={data.contact} onChange={set("contact")} />
      <Field name="message" label="Your question" optional hint={`Please avoid detailed medical information. ${data.message.length} / ${MAX}`} error={errors.message}>
        <textarea id="field-message" name="message" rows={4} value={data.message} onChange={input("message")} aria-invalid={errors.message ? true : undefined} aria-describedby={describedBy("field-message", { hint: true, error: errors.message })} />
      </Field>
      <div className={`field${errors.consent ? " field--error" : ""}`}>
        <label className="check">
          <input id="field-consent" name="consent" type="checkbox" checked={data.consent} onChange={input("consent")} aria-invalid={errors.consent ? true : undefined} aria-describedby={errors.consent ? "field-consent-error" : undefined} />
          <span>Brightside may contact me about this question.</span>
        </label>
        {errors.consent ? <p id="field-consent-error" className="field__error">{errors.consent}</p> : null}
      </div>
      <div className="booking__actions">
        <button type="submit" className="btn btn--coral booking__next">
          Send question <Icon name="arrow" />
        </button>
      </div>
    </form>
  );
}
