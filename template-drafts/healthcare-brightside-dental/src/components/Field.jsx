import React from "react";

/** Label, optional hint and error around one control whose id is `field-<name>`. */
export function Field({ name, label, hint, error, optional = false, children, className = "" }) {
  const id = `field-${name}`;
  return (
    <div className={`field${error ? " field--error" : ""} ${className}`.trim()}>
      <label htmlFor={id} className="field__label">
        {label}
        {optional ? <span className="field__optional"> (optional)</span> : null}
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

/** Radio group as a fieldset. The first radio carries `field-<name>` so errors can focus it. */
export function ChoiceGroup({ name, legend, hint, error, options, value, onChange, variant = "pills", className = "" }) {
  const id = `field-${name}`;
  const describe = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <fieldset className={`choices choices--${variant}${error ? " field--error" : ""} ${className}`.trim()} aria-describedby={describe}>
      <legend className="field__label">{legend}</legend>
      {hint ? (
        <p id={`${id}-hint`} className="field__hint">
          {hint}
        </p>
      ) : null}
      <div className="choices__options">
        {options.map((option, index) => (
          <label key={option.value} className={`choice${option.disabled ? " is-disabled" : ""}`}>
            <input
              type="radio"
              id={index === 0 ? id : undefined}
              name={name}
              value={option.value}
              checked={String(value) === String(option.value)}
              onChange={() => onChange(option.value)}
              disabled={option.disabled}
              aria-invalid={error ? true : undefined}
            />
            <span className="choice__body">
              {option.icon ? <span className="choice__icon">{option.icon}</span> : null}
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
