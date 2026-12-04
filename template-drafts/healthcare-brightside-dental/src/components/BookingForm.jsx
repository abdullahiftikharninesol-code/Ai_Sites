import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { clinicianOptions, formatTime, periodOf, preferredWhen, slotsForDay, visitFromParam, visitTypes } from "../data/booking.js";
import { site } from "../data/site.js";
import { addDays, describedBy, focusFirstError, formatLongDate, isEmail, isPhone, parseISODate, requestReference, toISODate } from "../lib/forms.js";
import { ChoiceGroup, Field } from "./Field.jsx";
import { Icon } from "./Icon.jsx";

const STEPS = ["Visit", "Date & time", "Your details", "Review"];
const MAX_NOTES = 500;
const FIELD_ORDER = [["visit", "patient"], ["date", "time"], ["firstName", "lastName", "email", "phone", "consent"], []];
const EMPTY = { visit: "", interest: "", patient: "", clinician: "", date: "", time: "", fallback: "soonest", firstName: "", lastName: "", email: "", phone: "", contact: "phone", notes: "", consent: false };

function validate(step, data) {
  const errors = {};
  if (step === 0) {
    if (!data.visit) errors.visit = "Choose the type of visit you need.";
    if (!data.patient) errors.patient = "Tell us whether you have visited before.";
  }
  if (step === 1) {
    const date = parseISODate(data.date);
    const today = new Date();
    const earliest = data.visit === "emergency" ? addDays(today, 0) : addDays(today, 1);
    if (!date) errors.date = "Choose a preferred date.";
    else if (date < earliest) errors.date = data.visit === "emergency" ? "Choose today or a later date." : "Choose a date from tomorrow onwards. For today, please call us.";
    else if (date > addDays(today, 90)) errors.date = "We take requests up to 90 days ahead.";
    else if (date.getDay() === 0) errors.date = "We are closed on Sundays. Please choose Monday to Saturday.";
    else if (!slotsForDay(date.getDay()).includes(data.time)) errors.time = "Choose a preferred start time.";
  }
  if (step === 2) {
    if (data.firstName.trim().length < 1) errors.firstName = "Enter your first name.";
    if (data.lastName.trim().length < 1) errors.lastName = "Enter your last name.";
    if (!isEmail(data.email)) errors.email = "Enter an email address, like name@example.com.";
    if (!isPhone(data.phone)) errors.phone = "Enter a phone number we can reach you on, using digits, spaces or +.";
    if (data.notes.length > MAX_NOTES) errors.notes = `Keep notes under ${MAX_NOTES} characters.`;
    if (!data.consent) errors.consent = "Please confirm you understand this is a request, not a confirmed appointment.";
  }
  return errors;
}

function Progress({ step }) {
  return (
    <div className="progress">
      <p className="progress__label" aria-hidden="true">
        Step {step + 1} of {STEPS.length}
      </p>
      <div className="progress__track" aria-hidden="true">
        <span style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
      </div>
      <ol className="progress__steps">
        {STEPS.map((label, index) => (
          <li key={label} aria-current={index === step ? "step" : undefined} className={index < step ? "is-done" : undefined}>
            <span className="progress__dot" aria-hidden="true">
              {index < step ? <Icon name="check" size={14} /> : index + 1}
            </span>
            <span className="progress__name">
              {label}
              {index < step ? <span className="visually-hidden"> (completed)</span> : null}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function BookingForm() {
  const [params] = useSearchParams();
  const initial = useMemo(() => {
    const { visit, interest } = visitFromParam(params.get("treatment"));
    const when = preferredWhen.some((option) => option.value === params.get("when")) ? params.get("when") : "soonest";
    const clinician = clinicianOptions.some((option) => option.value === params.get("clinician")) ? params.get("clinician") : "";
    return { ...EMPTY, visit, interest, fallback: when, clinician };
    // Prefill once from the link that opened the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [step, setStep] = useState(0);
  const [data, setData] = useState(initial);
  const [errors, setErrors] = useState({});
  const [sent, setSent] = useState(null);
  const heading = useRef(null);
  const mounted = useRef(false);

  useEffect(() => {
    if (mounted.current) heading.current?.focus();
    mounted.current = true;
  }, [step, sent]);

  const set = (key) => (value) => {
    setData((current) => ({ ...current, [key]: value, ...(key === "date" ? { time: "" } : {}) }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  };
  const input = (key) => (event) => set(key)(event.target.type === "checkbox" ? event.target.checked : event.target.value);

  const today = new Date();
  const date = parseISODate(data.date);
  const slots = date ? slotsForDay(date.getDay()) : [];
  const visitLabel = visitTypes.find((type) => type.value === data.visit)?.label ?? "";
  const clinicianLabel = clinicianOptions.find((option) => option.value === data.clinician)?.label ?? "No preference";

  const next = (event) => {
    event.preventDefault();
    const found = validate(step, data);
    setErrors(found);
    if (Object.values(found).some(Boolean)) return focusFirstError(found, FIELD_ORDER[step]);
    if (step < STEPS.length - 1) return setStep(step + 1);
    setSent({ ...data, reference: requestReference(data.date, data.time) });
  };

  if (sent)
    return (
      <div className="booking booking--done" role="status">
        <span className="booking__seal" aria-hidden="true">
          <Icon name="check" size={28} />
        </span>
        <h2 ref={heading} tabIndex={-1} className="booking__title">
          Request sent, thank you {sent.firstName.trim()}
        </h2>
        <p className="booking__lede">
          <strong>This is not yet a confirmed appointment.</strong> Our team will {sent.contact === "email" ? "email you" : "call you"} {site.responseTime} to confirm a time. Your requested slot is held only once we have spoken with you.
        </p>
        <dl className="summary">
          <div><dt>Reference</dt><dd>{sent.reference}</dd></div>
          <div><dt>Visit</dt><dd>{visitTypes.find((type) => type.value === sent.visit)?.label}{sent.interest ? ` (${sent.interest})` : ""}</dd></div>
          <div><dt>Preferred time</dt><dd>{formatLongDate(sent.date)}, {formatTime(sent.time)}</dd></div>
          <div><dt>If that is taken</dt><dd>{preferredWhen.find((option) => option.value === sent.fallback)?.label}</dd></div>
          <div><dt>Contact</dt><dd>{sent.contact === "email" ? sent.email : sent.phone}</dd></div>
        </dl>
        {sent.visit === "emergency" ? (
          <p className="notice notice--coral">
            <Icon name="alert" /> In pain now? Calling <a href={site.phoneHref}>{site.phone}</a> is the fastest way to reach us.
          </p>
        ) : null}
        <div className="booking__actions">
          <Link to="/new-patients" className="btn btn--outline">Prepare for your visit</Link>
          <button type="button" className="btn btn--ghost" onClick={() => { setSent(null); setData(EMPTY); setStep(0); }}>
            Make another request
          </button>
        </div>
      </div>
    );

  return (
    <form className="booking" onSubmit={next} noValidate aria-labelledby="booking-step-title">
      <Progress step={step} />
      <h2 id="booking-step-title" ref={heading} tabIndex={-1} className="booking__title">
        <span className="visually-hidden">Step {step + 1} of {STEPS.length}: </span>
        {["What can we help with?", "When would you like to come in?", "How can we reach you?", "Check and send your request"][step]}
      </h2>

      {step === 0 ? (
        <div className="booking__body">
          {data.interest ? (
            <p className="notice notice--aqua">
              <Icon name="sparkle" /> You chose <strong>{data.interest}</strong>. We will mention it in your request.
            </p>
          ) : null}
          <ChoiceGroup
            name="visit"
            legend="Type of visit"
            options={visitTypes.map((type) => ({ ...type, icon: <Icon name={type.icon} size={22} /> }))}
            value={data.visit}
            onChange={set("visit")}
            error={errors.visit}
            variant="cards"
          />
          {data.visit === "emergency" ? (
            <p className="notice notice--coral" role="note">
              <Icon name="alert" /> For pain or swelling today, please also call <a href={site.phoneHref}>{site.phone}</a>; emergency slots are held every weekday morning. If swelling affects your breathing or swallowing, call 911.
            </p>
          ) : null}
          <ChoiceGroup
            name="patient"
            legend="Have you visited Brightside before?"
            options={[{ value: "new", label: "I'm a new patient" }, { value: "existing", label: "I've visited before" }]}
            value={data.patient}
            onChange={set("patient")}
            error={errors.patient}
          />
          <Field name="clinician" label="Preferred clinician" optional>
            <select id="field-clinician" value={data.clinician} onChange={input("clinician")}>
              {clinicianOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </Field>
        </div>
      ) : null}

      {step === 1 ? (
        <div className="booking__body">
          <Field name="date" label="Preferred date" hint="Monday to Saturday. We are closed on Sundays." error={errors.date}>
            <input
              id="field-date"
              name="date"
              type="date"
              value={data.date}
              min={toISODate(data.visit === "emergency" ? today : addDays(today, 1))}
              max={toISODate(addDays(today, 90))}
              onChange={input("date")}
              aria-invalid={errors.date ? true : undefined}
              aria-describedby={describedBy("field-date", { hint: true, error: errors.date })}
            />
          </Field>
          {slots.length ? (
            <fieldset className={`choices choices--times${errors.time ? " field--error" : ""}`} aria-describedby={errors.time ? "field-time-error" : undefined}>
              <legend className="field__label">Preferred start time on {formatLongDate(data.date)}</legend>
              {["Morning", "Afternoon", "Evening"].map((period) => {
                const group = slots.filter((slot) => periodOf(slot) === period);
                if (!group.length) return null;
                return (
                  <div key={period} className="times__group">
                    <p className="times__period" aria-hidden="true">{period}</p>
                    <div className="choices__options">
                      {group.map((slot) => (
                        <label key={slot} className="choice">
                          <input type="radio" name="time" id={slot === slots[0] ? "field-time" : undefined} value={slot} checked={data.time === slot} onChange={() => set("time")(slot)} aria-invalid={errors.time ? true : undefined} />
                          <span className="choice__body"><span className="choice__label">{formatTime(slot)}</span></span>
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
              {errors.time ? <p id="field-time-error" className="field__error">{errors.time}</p> : null}
            </fieldset>
          ) : (
            <p className="field__hint times__empty">{data.date && date?.getDay() === 0 ? "We are closed on Sundays. Choose another date to see times." : "Choose a date to see available start times."}</p>
          )}
          <Field name="fallback" label="If that time is taken, what else suits you?">
            <select id="field-fallback" value={data.fallback} onChange={input("fallback")}>
              {preferredWhen.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </Field>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="booking__body">
          <div className="field-row">
            <Field name="firstName" label="First name" error={errors.firstName}>
              <input id="field-firstName" name="firstName" autoComplete="given-name" value={data.firstName} onChange={input("firstName")} aria-invalid={errors.firstName ? true : undefined} aria-describedby={describedBy("field-firstName", { error: errors.firstName })} />
            </Field>
            <Field name="lastName" label="Last name" error={errors.lastName}>
              <input id="field-lastName" name="lastName" autoComplete="family-name" value={data.lastName} onChange={input("lastName")} aria-invalid={errors.lastName ? true : undefined} aria-describedby={describedBy("field-lastName", { error: errors.lastName })} />
            </Field>
          </div>
          <div className="field-row">
            <Field name="email" label="Email" error={errors.email}>
              <input id="field-email" name="email" type="email" autoComplete="email" value={data.email} onChange={input("email")} aria-invalid={errors.email ? true : undefined} aria-describedby={describedBy("field-email", { error: errors.email })} />
            </Field>
            <Field name="phone" label="Phone" error={errors.phone}>
              <input id="field-phone" name="phone" type="tel" autoComplete="tel" value={data.phone} onChange={input("phone")} aria-invalid={errors.phone ? true : undefined} aria-describedby={describedBy("field-phone", { error: errors.phone })} />
            </Field>
          </div>
          <ChoiceGroup
            name="contact"
            legend="How should we confirm?"
            options={[{ value: "phone", label: "Call me" }, { value: "email", label: "Email me" }]}
            value={data.contact}
            onChange={set("contact")}
          />
          <Field name="notes" label="Anything we should know?" optional hint={`For example access needs or if you feel nervous. Please don't include detailed medical history; we ask for that privately. ${data.notes.length} / ${MAX_NOTES}`} error={errors.notes}>
            <textarea id="field-notes" name="notes" rows={4} value={data.notes} onChange={input("notes")} aria-invalid={errors.notes ? true : undefined} aria-describedby={describedBy("field-notes", { hint: true, error: errors.notes })} />
          </Field>
          <div className={`field${errors.consent ? " field--error" : ""}`}>
            <label className="check">
              <input id="field-consent" name="consent" type="checkbox" checked={data.consent} onChange={input("consent")} aria-invalid={errors.consent ? true : undefined} aria-describedby={errors.consent ? "field-consent-error" : undefined} />
              <span>I understand this is an appointment request. Brightside will contact me to confirm a time, and may use these details only to arrange my visit.</span>
            </label>
            {errors.consent ? <p id="field-consent-error" className="field__error">{errors.consent}</p> : null}
          </div>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="booking__body">
          <dl className="summary summary--review">
            <div>
              <dt>Visit</dt>
              <dd>{visitLabel}{data.interest ? ` (${data.interest})` : ""} · {data.patient === "new" ? "New patient" : "Returning patient"} · {clinicianLabel}</dd>
              <button type="button" className="link-button" onClick={() => setStep(0)}>Edit<span className="visually-hidden"> visit</span></button>
            </div>
            <div>
              <dt>Preferred time</dt>
              <dd>{formatLongDate(data.date)}, {formatTime(data.time)}. Otherwise: {preferredWhen.find((option) => option.value === data.fallback)?.label.toLowerCase()}</dd>
              <button type="button" className="link-button" onClick={() => setStep(1)}>Edit<span className="visually-hidden"> date and time</span></button>
            </div>
            <div>
              <dt>Your details</dt>
              <dd>{data.firstName} {data.lastName} · {data.email} · {data.phone} · Confirm by {data.contact}</dd>
              <button type="button" className="link-button" onClick={() => setStep(2)}>Edit<span className="visually-hidden"> your details</span></button>
            </div>
            {data.notes ? (
              <div>
                <dt>Notes</dt>
                <dd>{data.notes}</dd>
              </div>
            ) : null}
          </dl>
          <p className="notice notice--sand">
            <Icon name="calendar" /> Sending this does not book a confirmed appointment. We will contact you {site.responseTime} to agree a time.
          </p>
        </div>
      ) : null}

      <div className="booking__actions">
        {step > 0 ? (
          <button type="button" className="btn btn--ghost" onClick={() => setStep(step - 1)}>
            Back
          </button>
        ) : null}
        <button type="submit" className="btn btn--coral booking__next">
          {step < STEPS.length - 1 ? "Continue" : "Send request"} <Icon name="arrow" />
        </button>
      </div>
    </form>
  );
}
