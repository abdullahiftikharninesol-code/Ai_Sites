import React, { useEffect, useRef, useState } from "react";
import { Field } from "./Field.jsx";
import { Icon } from "./Icon.jsx";
import { addDays, describedBy, focusFirstError, formatLongDate, isEmail, isPhone, parseISODate, toISODate } from "../lib/forms.js";

const EMPTY = { name: "", email: "", phone: "", date: "", guests: "12", space: "The Salon", format: "The tasting menu", message: "" };
const ORDER = ["name", "email", "phone", "date", "guests", "message"];
const MAX_MESSAGE = 600;

function validate(data) {
  const errors = {};
  const date = parseISODate(data.date);
  const guests = Number(data.guests);
  if (data.name.trim().length < 2) errors.name = "Enter your name.";
  if (!isEmail(data.email)) errors.email = "Enter an email address such as name@example.com.";
  if (!isPhone(data.phone)) errors.phone = "Enter a phone number using digits, spaces or +.";
  if (!date) errors.date = "Choose a preferred date.";
  else if (date < addDays(new Date(), 7)) errors.date = "Private events need at least seven days' notice.";
  if (!Number.isInteger(guests) || guests < 6 || guests > 30) errors.guests = "Private dining is for 6 to 30 guests.";
  else if (data.space === "The Chef's Counter" && guests > 8) errors.guests = "The chef's counter seats up to eight.";
  if (data.message.length > MAX_MESSAGE) errors.message = `Keep your message under ${MAX_MESSAGE} characters.`;
  return errors;
}

export function PrivateDiningForm() {
  const [data, setData] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [sent, setSent] = useState(null);
  const heading = useRef(null);

  useEffect(() => {
    if (sent) heading.current?.focus();
  }, [sent]);

  const input = (key) => (event) => {
    setData((current) => ({ ...current, [key]: event.target.value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  };
  const submit = (event) => {
    event.preventDefault();
    const found = validate(data);
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError(found, ORDER);
    setSent(data);
  };
  const aria = (key, hint) => ({
    "aria-invalid": errors[key] ? true : undefined,
    "aria-describedby": describedBy(`field-${key}`, { hint, error: errors[key] }),
  });

  if (sent)
    return (
      <div className="booking booking--done" role="status">
        <span className="booking__seal" aria-hidden="true">
          <Icon name="check" size={26} />
        </span>
        <h3 ref={heading} tabIndex={-1} className="booking__title">
          Enquiry received
        </h3>
        <p>
          Thank you. Our events team will reply to <strong>{sent.email}</strong> within two working days with availability and menus for {sent.guests} guests on {formatLongDate(sent.date)}. Nothing is booked until we confirm.
        </p>
        <button type="button" className="btn btn--ghost" onClick={() => { setSent(null); setData(EMPTY); }}>
          Send another enquiry
        </button>
      </div>
    );

  return (
    <form className="booking booking--flat" onSubmit={submit} noValidate>
      <div className="field-row">
        <Field name="name" label="Name" error={errors.name}>
          <input id="field-name" name="name" autoComplete="name" value={data.name} onChange={input("name")} {...aria("name")} />
        </Field>
        <Field name="email" label="Email" error={errors.email}>
          <input id="field-email" name="email" type="email" autoComplete="email" value={data.email} onChange={input("email")} {...aria("email")} />
        </Field>
      </div>
      <div className="field-row">
        <Field name="phone" label="Phone" optional error={errors.phone}>
          <input id="field-phone" name="phone" type="tel" autoComplete="tel" value={data.phone} onChange={input("phone")} {...aria("phone")} />
        </Field>
        <Field name="date" label="Preferred date" error={errors.date}>
          <input id="field-date" name="date" type="date" min={toISODate(addDays(new Date(), 7))} value={data.date} onChange={input("date")} {...aria("date")} />
        </Field>
      </div>
      <div className="field-row">
        <Field name="guests" label="Guests" hint="6 to 30" error={errors.guests}>
          <input id="field-guests" name="guests" type="number" inputMode="numeric" min={6} max={30} value={data.guests} onChange={input("guests")} {...aria("guests", true)} />
        </Field>
        <Field name="space" label="Space">
          <select id="field-space" name="space" value={data.space} onChange={input("space")}>
            <option>The Salon</option>
            <option>The Chef's Counter</option>
            <option>Not sure yet</option>
          </select>
        </Field>
      </div>
      <Field name="format" label="Format">
        <select id="field-format" name="format" value={data.format} onChange={input("format")}>
          <option>The tasting menu</option>
          <option>A family-style feast</option>
          <option>Celebration reception</option>
        </select>
      </Field>
      <Field name="message" label="Tell us about the occasion" optional hint={`${data.message.length} / ${MAX_MESSAGE} characters`} error={errors.message}>
        <textarea id="field-message" name="message" rows={4} value={data.message} onChange={input("message")} {...aria("message", true)} />
      </Field>
      <div className="booking__actions">
        <span className="field__hint">We reply within two working days.</span>
        <button type="submit" className="btn btn--gold">
          Send enquiry <Icon name="arrow" />
        </button>
      </div>
    </form>
  );
}
