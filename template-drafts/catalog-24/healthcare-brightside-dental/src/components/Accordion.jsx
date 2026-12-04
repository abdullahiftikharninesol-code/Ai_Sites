import React, { useId, useState } from "react";
import { Icon } from "./Icon.jsx";

/** FAQ accordion: one heading button per item, panels toggle independently. */
export function Accordion({ items, headingLevel = 3, className = "" }) {
  const [open, setOpen] = useState(() => new Set());
  const base = useId().replace(/:/g, "");
  const Heading = `h${headingLevel}`;
  const toggle = (i) =>
    setOpen((current) => {
      const next = new Set(current);
      next.has(i) ? next.delete(i) : next.add(i);
      return next;
    });

  return (
    <div className={`accordion ${className}`.trim()}>
      {items.map((item, i) => {
        const expanded = open.has(i);
        return (
          <div key={item.q} className={`accordion__item${expanded ? " is-open" : ""}`}>
            <Heading className="accordion__heading">
              <button type="button" id={`${base}-b${i}`} aria-expanded={expanded} aria-controls={`${base}-p${i}`} onClick={() => toggle(i)}>
                <span>{item.q}</span>
                <span className="accordion__icon" aria-hidden="true">
                  <Icon name="plus" size={18} />
                </span>
              </button>
            </Heading>
            <div id={`${base}-p${i}`} role="region" aria-labelledby={`${base}-b${i}`} className="accordion__panel" hidden={!expanded}>
              <p>{item.a}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
