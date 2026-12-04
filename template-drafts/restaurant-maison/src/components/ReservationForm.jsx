import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChoiceGroup, Field } from "./Field.jsx";
import { Icon } from "./Icon.jsx";
import { addDays, describedBy, focusFirstError, formatLongDate, isEmail, isPhone, parseISODate, toISODate } from "../lib/forms.js";

const STEPS = ["Your visit", "Time", "Your details"];
const DINNER = ["6:00 pm", "6:30 pm", "7:00 pm", "7:30 pm", "8:00 pm", "8:30 pm", "9:00 pm", "9:30 pm"];
const LUNCH = ["12:00 pm", "12:30 pm", "1:00 pm", "1:30 pm", "2:00 pm"];
const SEATING = [
  { value: "dining-room", label: "Dining room", detail: "Tables for one to six" },
  { value: "counter", label: "Chef's counter", detail: "Dinner only, up to four guests" },
];
const DIETS = ["Vegetarian", "Pescatarian", "Gluten-free", "Dairy-free", "Shellfish allergy", "Nut allergy"];
const MAX_NOTES = 400;
const EMPTY = { guests: "2", date: "", seating: "dining-room", time: "", flexible: false, name: "", email: "", phone: "", diets: [], occasion: "", notes: "", consent: false };
const FIELD_ORDER = [["guests", "date", "seating"], ["time"], ["name", "email", "phone", "notes", "consent"]];

const slotsFor = (iso) => (parseISODate(iso)?.getDay() === 0 ? LUNCH : DINNER);

/** "7:30 pm" -> "1930", used in the request reference. */
function to24h(time) {
  const [, h, m, period] = /^(\d{1,2}):(\d{2}) (am|pm)$/.exec(time) ?? [];
  if (!h) return "0000";
  const hours = (Number(h) % 12) + (period === "pm" ? 12 : 0);
  return `${String(hours).padStart(2, "0")}${m}`;
}

function validate(step, data) {
  const errors = {};
  if (step === 0) {
    const date = parseISODate(data.date);
    const today = new Date();
    if (!date) errors.date = "Choose the date you would like to visit.";
    else if (date < addDays(today, 1)) errors.date = "Choose a date from tomorrow onwards.";
    else if (date > addDays(today, 60)) errors.date = "We take requests up to 60 days ahead.";
    else if ([1, 2].includes(date.getDay())) errors.date = "We are closed on Mondays and Tuesdays.";
    else if (date.getDay() === 0 && data.seating === "counter") errors.seating = "The chef's counter is open for dinner only.";
    if (data.seating === "counter" && Number(data.guests) > 4) errors.seating = "The chef's counter seats up to four guests.";
  }
  if (step === 1 && !slotsFor(data.date).includes(data.time)) errors.time = "Choose a preferred time.";
  if (step === 2) {
    if (data.name.trim().length < 2) errors.name = "Enter the name for the reservation.";
    if (!isEmail(data.email)) errors.email = "Enter an email address such as name@example.com.";
    if (!isPhone(data.phone)) errors.phone = "Enter a phone number using digits, spaces or +.";
    if (data.notes.length > MAX_NOTES) errors.notes = `Keep notes under ${MAX_NOTES} characters.`;
    if (!data.consent) errors.consent = "Please confirm you understand this is a request.";
  }
  return errors;
}

export function ReservationForm() {
  const [step, setStep] = useState(0);
  const [data, setData] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [submitted, setSubmitted] = useState(null);
  const heading = useRef(null);
  const mounted = useRef(false);

  useEffect(() => {
    if (mounted.current) heading.current?.focus();
    mounted.current = true;
  }, [step, submitted]);

  const set = (key) => (value) => {
    setData((current) => ({ ...current, [key]: value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  };
  const input = (key) => (event) => set(key)(event.target.type === "checkbox" ? event.target.checked : event.target.value);
  const toggleDiet = (diet) => set("diets")(data.diets.includes(diet) ? data.diets.filter((item) => item !== diet) : [...data.diets, diet]);

  const next = (event) => {
    event.preventDefault();
    const found = validate(step, data);
    setErrors(found);
    if (Object.values(found).some(Boolean)) return focusFirstError(found, FIELD_ORDER[step]);
    if (step < STEPS.length - 1) return setStep(step + 1);
    const reference = `MS-${data.date.slice(2).replaceAll("-", "")}-${data.guests}${to24h(data.time)}`;
    setSubmitted({ ...data, reference });
  };

  const today = new Date();
  const summary = `${formatLongDate(data.date)} · ${data.guests} ${data.guests === "1" ? "guest" : "guests"}${data.time ? ` · ${data.time}` : ""}`;

  if (submitted)
    return (
      <div className="booking booking--done" role="status">
        <span className="booking__seal" aria-hidden="true">
          <Icon name="check" size={26} />
        </span>
        <h2 ref={heading} tabIndex={-1} className="booking__title">
          Request received
        </h2>
        <p>
          Thank you, {submitted.name.trim().split(" ")[0]}. This is a request, not yet a confirmed table. We reply to <strong>{submitted.email}</strong> within one working day.
        </p>
        <dl className="booking__summary">
          <div><dt>Reference</dt><dd>{submitted.reference}</dd></div>
          <div><dt>Date</dt><dd>{formatLongDate(submitted.date)}</dd></div>
          <div><dt>Time</dt><dd>{submitted.time}{submitted.flexible ? " (flexible)" : ""}</dd></div>
          <div><dt>Guests</dt><dd>{submitted.guests}</dd></div>
          <div><dt>Seating</dt><dd>{SEATING.find((item) => item.value === submitted.seating)?.label}</dd></div>
          {submitted.diets.length ? <div><dt>Dietary notes</dt><dd>{submitted.diets.join(", ")}</dd></div> : null}
        </dl>
        <button type="button" className="btn btn--ghost" onClick={() => { setSubmitted(null); setData(EMPTY); setStep(0); }}>
          Make another request
        </button>
      </div>
    );

  return (
    <form className="booking" onSubmit={next} noValidate>
      <ol className="booking__steps">
        {STEPS.map((label, index) => (
          <li key={label} aria-current={index === step ? "step" : undefined} className={index < step ? "is-done" : undefined}>
            <span>{String(index + 1).padStart(2, "0")}</span> {label}
          </li>
        ))}
      </ol>
      <h2 ref={heading} tabIndex={-1} className="booking__title">
        <span className="visually-hidden">Step {step + 1} of {STEPS.length}: </span>
        {STEPS[step]}
      </h2>

      {step === 0 ? (
        <div className="booking__body">
          <ChoiceGroup
            name="guests"
            legend="Guests"
            hint={<>For seven or more, please see <Link to="/private-dining">private dining</Link>.</>}
            options={["1", "2", "3", "4", "5", "6"].map((value) => ({ value, label: value }))}
            value={data.guests}
            onChange={set("guests")}
            variant="segmented"
          />
          <Field name="date" label="Date" hint="Wednesday to Saturday for dinner, Sunday for lunch." error={errors.date}>
            <input id="field-date" name="date" type="date" value={data.date} min={toISODate(addDays(today, 1))} max={toISODate(addDays(today, 60))} onChange={input("date")} aria-invalid={errors.date ? true : undefined} aria-describedby={describedBy("field-date", { hint: true, error: errors.date })} />
          </Field>
          <ChoiceGroup name="seating" legend="Seating" options={SEATING} value={data.seating} onChange={set("seating")} error={errors.seating} variant="cards" />
        </div>
      ) : null}

      {step === 1 ? (
        <div className="booking__body">
          <p className="booking__recap">{summary}</p>
          <ChoiceGroup
            name="time"
            legend={parseISODate(data.date)?.getDay() === 0 ? "Preferred lunch time" : "Preferred dinner time"}
            options={slotsFor(data.date).map((value) => ({ value, label: value }))}
            value={data.time}
            onChange={set("time")}
            error={errors.time}
          />
          <label className="check">
            <input type="checkbox" checked={data.flexible} onChange={input("flexible")} />
            <span>I am flexible by 30 minutes either way</span>
          </label>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="booking__body">
          <p className="booking__recap">
            {summary}
            <button type="button" className="text-link" onClick={() => setStep(0)}>Change</button>
          </p>
          <div className="field-row">
            <Field name="name" label="Full name" error={errors.name}>
              <input id="field-name" name="name" autoComplete="name" value={data.name} onChange={input("name")} aria-invalid={errors.name ? true : undefined} aria-describedby={describedBy("field-name", { error: errors.name })} />
            </Field>
            <Field name="email" label="Email" error={errors.email}>
              <input id="field-email" name="email" type="email" autoComplete="email" value={data.email} onChange={input("email")} aria-invalid={errors.email ? true : undefined} aria-describedby={describedBy("field-email", { error: errors.email })} />
            </Field>
          </div>
          <Field name="phone" label="Phone" optional error={errors.phone}>
            <input id="field-phone" name="phone" type="tel" autoComplete="tel" value={data.phone} onChange={input("phone")} aria-invalid={errors.phone ? true : undefined} aria-describedby={describedBy("field-phone", { error: errors.phone })} />
          </Field>
          <fieldset className="choice-group choice-group--checks">
            <legend>Dietary requirements</legend>
            <div className="choice-group__options">
              {DIETS.map((diet) => (
                <label key={diet} className="choice">
                  <input type="checkbox" checked={data.diets.includes(diet)} onChange={() => toggleDiet(diet)} />
                  <span className="choice__body"><span className="choice__label">{diet}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          <Field name="occasion" label="Occasion" optional>
            <select id="field-occasion" name="occasion" value={data.occasion} onChange={input("occasion")}>
              <option value="">No particular occasion</option>
              <option>Birthday</option>
              <option>Anniversary</option>
              <option>Celebration</option>
              <option>Business dinner</option>
            </select>
          </Field>
          <Field name="notes" label="Anything else we should know?" optional hint={`${data.notes.length} / ${MAX_NOTES} characters`} error={errors.notes}>
            <textarea id="field-notes" name="notes" rows={4} value={data.notes} onChange={input("notes")} aria-invalid={errors.notes ? true : undefined} aria-describedby={describedBy("field-notes", { hint: true, error: errors.notes })} />
          </Field>
          <div className={`field${errors.consent ? " field--error" : ""}`}>
            <label className="check">
              <input id="field-consent" name="consent" type="checkbox" checked={data.consent} onChange={input("consent")} aria-invalid={errors.consent ? true : undefined} aria-describedby={errors.consent ? "field-consent-error" : undefined} />
              <span>I understand this is a request and the restaurant will confirm by email. Cancellations need 48 hours' notice.</span>
            </label>
            {errors.consent ? <p id="field-consent-error" className="field__error">{errors.consent}</p> : null}
          </div>
        </div>
      ) : null}

      <div className="booking__actions">
        {step > 0 ? (
          <button type="button" className="btn btn--ghost" onClick={() => setStep(step - 1)}>
            Back
          </button>
        ) : <span />}
        <button type="submit" className="btn btn--gold">
          {step < STEPS.length - 1 ? "Continue" : "Send request"} <Icon name="arrow" />
        </button>
      </div>
    </form>
  );
}
