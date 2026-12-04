import React, { useState } from "react";
import { courses, diets } from "../data/menu.js";
import { Icon } from "./Icon.jsx";
import { Picture } from "./Picture.jsx";

const STATUS = {
  yes: "As written",
  adapted: "Adapted on request",
  no: "Replaced with an alternative",
};

/**
 * Tasting menu as an accordion, with a dietary view that marks each course.
 * `facts` sits above the dietary view in the side column; `note` follows the list.
 */
export function CourseList({ facts = null, note = null }) {
  const [diet, setDiet] = useState(null);
  const [open, setOpen] = useState(courses[0].numeral);
  const selected = diets.find((item) => item.id === diet);
  const counts = { yes: 0, adapted: 0, no: 0 };
  if (diet) courses.forEach((course) => (counts[course.adaptations[diet]] += 1));

  return (
    <div className="courses">
      <div className="courses__aside">
        {facts}
        <div className="diet-filter" role="group" aria-labelledby="diet-filter-label">
          <span className="label" id="diet-filter-label">Dietary view</span>
          <div className="diet-filter__chips">
            {[{ id: null, label: "Full menu" }, ...diets].map((item) => (
              <button key={item.label} type="button" className="chip" aria-pressed={diet === item.id} onClick={() => setDiet(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <p className="diet-summary" aria-live="polite">
          {selected
            ? `${selected.label}: ${counts.yes} served as written, ${counts.adapted} adapted, ${counts.no} replaced.`
            : "Choose a dietary view to see how each course can be adapted."}
        </p>
      </div>
      <ol className="course-list">
        {courses.map((course) => {
          const status = diet ? course.adaptations[diet] : null;
          const expanded = open === course.numeral;
          const id = `course-${course.numeral}`;
          return (
            <li key={course.numeral} className={`course${status ? ` course--${status}` : ""}${expanded ? " is-open" : ""}`}>
              <h3 className="course__heading">
                <button
                  type="button"
                  id={`${id}-button`}
                  aria-expanded={expanded}
                  aria-controls={`${id}-panel`}
                  onClick={() => setOpen(expanded ? null : course.numeral)}
                >
                  <span className="course__numeral" aria-hidden="true">
                    {course.numeral}
                  </span>
                  <span className="course__name">
                    <span className="course__title">{course.title}</span>
                    <span className="course__components">{course.components}</span>
                  </span>
                  {status ? <span className={`diet-badge diet-badge--${status}`}>{STATUS[status]}</span> : null}
                  <Icon name="chevron" />
                </button>
              </h3>
              <div id={`${id}-panel`} role="region" aria-labelledby={`${id}-button`} className="course__detail" hidden={!expanded}>
                <Picture image={course.image} sizes="(min-width: 900px) 220px, 40vw" className="course__image" />
                <div>
                  <p>{course.description}</p>
                  <dl className="course__facts">
                    <div>
                      <dt>Allergens</dt>
                      <dd>{course.allergens.join(", ")}</dd>
                    </div>
                    <div>
                      <dt>Classic pairing</dt>
                      <dd>{course.pairing}</dd>
                    </div>
                  </dl>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {note}
    </div>
  );
}
