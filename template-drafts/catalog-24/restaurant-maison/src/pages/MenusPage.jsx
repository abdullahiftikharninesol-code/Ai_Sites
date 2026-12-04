import React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CourseList } from "../components/CourseList.jsx";
import { Icon } from "../components/Icon.jsx";
import { Picture } from "../components/Picture.jsx";
import { Tabs } from "../components/Tabs.jsx";
import { images } from "../data/images.js";
import { allergenNotes, courses, pairings, tasting } from "../data/menu.js";
import { site } from "../data/site.js";

function TastingPanel() {
  return (
    <div className="menu-panel">
      <CourseList
        facts={
          <dl className="menu-panel__facts">
            <div><dt>Price</dt><dd>{tasting.price} <span>{tasting.priceNote}</span></dd></div>
            <div><dt>Length</dt><dd>{tasting.duration}</dd></div>
            <div><dt>Served</dt><dd>Dinner Wednesday – Saturday, Sunday lunch</dd></div>
          </dl>
        }
        note={<p className="menu-panel__note">{tasting.note}</p>}
      />
    </div>
  );
}

function WinePanel() {
  return (
    <div className="menu-panel">
      <div className="pairings">
        {pairings.map((pairing) => (
          <article key={pairing.name} className="pairing">
            <header>
              <h3 className="display-4">{pairing.name}</h3>
              <p className="pairing__price">{pairing.price} <span>per guest</span></p>
            </header>
            <p>{pairing.description}</p>
            <ol>
              {pairing.list.map(([course, pour], index) => (
                <li key={course}>
                  <span className="pairing__course">{courses[index]?.numeral} · {course}</span>
                  <span>{pour}</span>
                </li>
              ))}
            </ol>
          </article>
        ))}
      </div>
      <p className="menu-panel__note">The full list of four hundred wines is available at the table, with bottles from $58.</p>
    </div>
  );
}

function DietaryPanel() {
  const allergens = [...new Set(courses.flatMap((course) => course.allergens))].sort();
  return (
    <div className="menu-panel dietary">
      <div>
        <h3 className="display-4">Cooking for every guest</h3>
        {allergenNotes.map((note) => (
          <p key={note}>{note}</p>
        ))}
        <p>
          Questions before you visit? Call <a href={site.phoneHref}>{site.phone}</a> or write to <a href={`mailto:${site.email}`}>{site.email}</a>.
        </p>
      </div>
      <div className="dietary__table">
        <h3 className="label">Allergens on this menu</h3>
        <table>
          <caption className="visually-hidden">Courses containing each allergen</caption>
          <thead>
            <tr>
              <th scope="col">Allergen</th>
              <th scope="col">Courses</th>
            </tr>
          </thead>
          <tbody>
            {allergens.map((allergen) => (
              <tr key={allergen}>
                <th scope="row">{allergen}</th>
                <td>{courses.filter((course) => course.allergens.includes(allergen)).map((course) => course.title).join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const TABS = [
  { id: "tasting", label: "Tasting menu", content: <TastingPanel /> },
  { id: "wine", label: "Wine pairing", content: <WinePanel /> },
  { id: "dietary", label: "Dietary", content: <DietaryPanel /> },
];

export default function MenusPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("menu");
  const tab = TABS.some((item) => item.id === requested) ? requested : "tasting";

  return (
    <>
      <section className="menus-hero" aria-labelledby="menus-title">
        <div className="menus-hero__copy">
          <p className="label">{tasting.season} · Six courses</p>
          <h1 id="menus-title" className="display-1">
            The <em>menus</em>
          </h1>
          <p className="lede">One tasting menu, written each week around what arrives from the boats and from Hollin Farm. Every course can be adapted with notice.</p>
        </div>
        <Picture image={images.turbot} priority sizes="(min-width: 960px) 34vw, 70vw" className="menus-hero__image" />
      </section>

      <section className="section menus-body" aria-labelledby="menus-details">
        <h2 id="menus-details" className="visually-hidden">
          Menu details
        </h2>
        <Tabs label="Menus" idPrefix="menus" tabs={TABS} value={tab} onChange={(id) => setParams(id === "tasting" ? {} : { menu: id }, { replace: true })} />
      </section>

      <section className="cta-band interlude" aria-labelledby="menus-cta">
        <h2 id="menus-cta" className="display-3">
          Join us at the table
        </h2>
        <p>Requests open 60 days ahead. We confirm every table personally.</p>
        <Link to="/reservations" className="btn btn--wine">
          Request a table <Icon name="arrow" />
        </Link>
      </section>
    </>
  );
}
