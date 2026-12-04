import React, { useRef } from "react";

/**
 * Accessible tabs with roving focus. Arrow keys follow the orientation (Left/Right or Up/Down),
 * Home and End jump to the ends. `renderTab` customises tab content (e.g. profile tabs).
 */
export function Tabs({ label, tabs, value, onChange, idPrefix = "tabs", orientation = "horizontal", className = "", renderTab }) {
  const buttons = useRef([]);
  const index = Math.max(0, tabs.findIndex((tab) => tab.id === value));
  const vertical = orientation === "vertical";

  const onKeyDown = (event) => {
    const last = tabs.length - 1;
    const forward = vertical ? ["ArrowDown", "ArrowRight"] : ["ArrowRight"];
    const back = vertical ? ["ArrowUp", "ArrowLeft"] : ["ArrowLeft"];
    let next;
    if (forward.includes(event.key)) next = index === last ? 0 : index + 1;
    else if (back.includes(event.key)) next = index === 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    if (next === undefined) return;
    event.preventDefault();
    onChange(tabs[next].id);
    buttons.current[next]?.focus();
  };

  return (
    <div className={`tabs tabs--${orientation} ${className}`.trim()}>
      <div className="tabs__list" role="tablist" aria-label={label} aria-orientation={orientation} onKeyDown={onKeyDown}>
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
              {renderTab ? renderTab(tab, selected) : tab.label}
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
