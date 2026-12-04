import React from "react";

/** Label, optional hint and error message around a single control with id `field-<name>`. */
export function Field({ name, label, hint, error, optional = false, children }) {
  const id = `field-${name}`;
  return (
    <div className={`field${error ? " field--error" : ""}`}>
      <label htmlFor={id}>
        {label}
        {optional ? <span className="field__optional">Optional</span> : null}
      </label>
      {hint ? (
        <p id={`${id}-hint`} className="field__hint">
          {hint}
        </p>
      ) : null}
      {children}
      {error ? (
        <p id={`${id}-error`} className="field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Radio group rendered as a fieldset; the error is announced through the legend's group. */
export function ChoiceGroup({ name, legend, hint, error, options, value, onChange, variant = "chips" }) {
  const id = `field-${name}`;
  const describe = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <fieldset className={`choice-group choice-group--${variant}${error ? " field--error" : ""}`} aria-describedby={describe}>
      <legend>{legend}</legend>
      {hint ? (
        <p id={`${id}-hint`} className="field__hint">
          {hint}
        </p>
      ) : null}
      <div className="choice-group__options">
        {options.map((option, index) => (
          <label key={option.value} className="choice">
            <input
              type="radio"
              id={index === 0 ? id : undefined}
              name={name}
              value={option.value}
              checked={String(value) === String(option.value)}
              onChange={() => onChange(option.value)}
              aria-invalid={error ? true : undefined}
            />
            <span className="choice__body">
              <span className="choice__label">{option.label}</span>
              {option.detail ? <span className="choice__detail">{option.detail}</span> : null}
            </span>
          </label>
        ))}
      </div>
      {error ? (
        <p id={`${id}-error`} className="field__error">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
