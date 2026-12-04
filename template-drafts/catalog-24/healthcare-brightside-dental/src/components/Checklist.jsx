import React, { useState } from "react";
import { checklist } from "../data/patients.js";

/** Interactive "what to bring" list with a progress meter. State stays on this page only. */
export function Checklist() {
  const [done, setDone] = useState(() => new Set());
  const toggle = (id) =>
    setDone((current) => {
      const next = new Set(current);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  const count = done.size;
  const complete = count === checklist.length;

  return (
    <div className="checklist">
      <div className="checklist__meter">
        <p aria-live="polite">
          <strong>{count} of {checklist.length}</strong> ready{complete ? ": you're all set." : ""}
        </p>
        <div className="checklist__bar" aria-hidden="true">
          <span style={{ width: `${(count / checklist.length) * 100}%` }} />
        </div>
      </div>
      <ul className="checklist__items">
        {checklist.map((item) => (
          <li key={item.id}>
            <label className={`checklist__item${done.has(item.id) ? " is-done" : ""}`}>
              <input type="checkbox" checked={done.has(item.id)} onChange={() => toggle(item.id)} />
              <span className="checklist__box" aria-hidden="true" />
              <span className="checklist__text">
                <span className="checklist__label">{item.label}</span>
                <span className="checklist__detail">{item.detail}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {count ? (
        <button type="button" className="link-button" onClick={() => setDone(new Set())}>
          Clear checklist
        </button>
      ) : null}
    </div>
  );
}
