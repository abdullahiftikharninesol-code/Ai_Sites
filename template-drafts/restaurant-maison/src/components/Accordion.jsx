import React, { useId, useState } from "react";
import { Icon } from "./Icon.jsx";

/** Disclosure list: every item opens independently. */
export function Accordion({ items, headingLevel = 3 }) {
  const [open, setOpen] = useState(() => new Set());
  const base = useId();
  const Heading = `h${headingLevel}`;
  const toggle = (index) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  return (
    <div className="accordion">
      {items.map((item, index) => {
        const expanded = open.has(index);
        const buttonId = `${base}-button-${index}`;
        const panelId = `${base}-panel-${index}`;
        return (
          <div key={item.q} className={`accordion__item${expanded ? " is-open" : ""}`}>
            <Heading className="accordion__heading">
              <button id={buttonId} type="button" aria-expanded={expanded} aria-controls={panelId} onClick={() => toggle(index)}>
                <span>{item.q}</span>
                <Icon name="chevron" />
              </button>
            </Heading>
            <div id={panelId} role="region" aria-labelledby={buttonId} className="accordion__panel" hidden={!expanded}>
              <p>{item.a}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
