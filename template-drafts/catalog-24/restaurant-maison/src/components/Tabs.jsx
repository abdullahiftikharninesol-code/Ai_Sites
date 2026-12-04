import React, { useRef } from "react";

/** Accessible tabs with roving focus (arrow keys, Home and End). */
export function Tabs({ label, tabs, value, onChange, idPrefix = "tabs" }) {
  const buttons = useRef([]);
  const index = Math.max(0, tabs.findIndex((tab) => tab.id === value));

  const onKeyDown = (event) => {
    const last = tabs.length - 1;
    const next = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onChange(tabs[next].id);
    buttons.current[next]?.focus();
  };

  return (
    <div className="tabs">
      <div className="tabs__list" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {tabs.map((tab, i) => {
          const selected = i === index;
          return (
            <button
              key={tab.id}
              ref={(node) => (buttons.current[i] = node)}
              id={`${idPrefix}-tab-${tab.id}`}
              type="button"
              role="tab"
              className="tabs__tab"
              aria-selected={selected}
              aria-controls={`${idPrefix}-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(tab.id)}
            >
              <span className="tabs__index">0{i + 1}</span>
              {tab.label}
            </button>
          );
        })}
      </div>
      {tabs.map((tab, i) => (
        <div
          key={tab.id}
          id={`${idPrefix}-panel-${tab.id}`}
          role="tabpanel"
          aria-labelledby={`${idPrefix}-tab-${tab.id}`}
          className="tabs__panel"
          hidden={i !== index}
          tabIndex={0}
        >
          {i === index ? tab.content : null}
        </div>
      ))}
    </div>
  );
}
