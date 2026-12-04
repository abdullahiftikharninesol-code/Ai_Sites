import React, { useState } from "react";
import { courses } from "../data/menu.js";
import { Picture } from "./Picture.jsx";

/** Course list beside a single image that follows the course in focus. */
export function CourseProgression() {
  const [active, setActive] = useState(0);
  const course = courses[active];
  return (
    <div className="progression">
      <figure className="progression__figure">
        <Picture key={course.numeral} image={course.image} sizes="(min-width: 960px) 40vw, 100vw" className="progression__image" />
        <figcaption>
          <span className="label">Course {course.numeral}</span> {course.title}
        </figcaption>
      </figure>
      <ol className="progression__list">
        {courses.map((item, index) => (
          <li key={item.numeral}>
            <button
              type="button"
              aria-pressed={index === active}
              onClick={() => setActive(index)}
              onMouseEnter={() => setActive(index)}
              onFocus={() => setActive(index)}
            >
              <span className="progression__numeral" aria-hidden="true">
                {item.numeral}
              </span>
              <span className="progression__title">{item.title}</span>
              <span className="progression__components">{item.components}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
