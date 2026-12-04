import React from "react";
import { Link } from "react-router-dom";

/** Rising-sun-over-a-smile mark with the practice name. */
export function LogoMark({ size = 36 }) {
  return (
    <svg className="logo__mark" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <rect width="40" height="40" rx="12" fill="#0b4f5c" />
      <circle cx="20" cy="17" r="6" fill="#e8603c" />
      <path d="M9 22.5c3 6 19 6 22 0" fill="none" stroke="#5fd3c6" strokeWidth="3.4" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ onClick, className = "" }) {
  return (
    <Link to="/" className={`logo ${className}`.trim()} onClick={onClick} aria-label="Brightside Dental, home">
      <LogoMark />
      <span className="logo__text">
        Brightside <span>Dental</span>
      </span>
    </Link>
  );
}
