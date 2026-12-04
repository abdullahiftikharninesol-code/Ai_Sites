import React, { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { site } from "../data/site.js";
import { categories, formatPrice, treatments } from "../data/treatments.js";
import { Icon } from "./Icon.jsx";
import { Modal } from "./Modal.jsx";

const ICONS = { general: "tooth", cosmetic: "sparkle", orthodontic: "align", emergency: "alert" };

/** Filterable treatment list (synced to ?category=) with a details dialog per treatment. */
export function TreatmentFinder() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("category");
  const filter = categories.some((category) => category.id === requested) ? requested : "all";
  const [openId, setOpenId] = useState(null);
  const visible = filter === "all" ? treatments : treatments.filter((treatment) => treatment.category === filter);
  const active = treatments.find((treatment) => treatment.id === openId);
  const categoryOf = (id) => categories.find((category) => category.id === id);

  const choose = (id) => setParams(id === "all" ? {} : { category: id }, { replace: true, preventScrollReset: true });

  return (
    <div className="finder">
      <div className="finder__filters" role="group" aria-label="Filter treatments by type">
        {[{ id: "all", label: "All treatments" }, ...categories].map((category) => {
          const count = category.id === "all" ? treatments.length : treatments.filter((treatment) => treatment.category === category.id).length;
          return (
            <button key={category.id} type="button" className={`filter-chip filter-chip--${category.id}`} aria-pressed={filter === category.id} onClick={() => choose(category.id)}>
              {category.label}
              <span className="filter-chip__count">{count}</span>
            </button>
          );
        })}
      </div>
      <p className="finder__status" aria-live="polite">
        Showing {visible.length} {visible.length === 1 ? "treatment" : "treatments"}
        {filter === "all" ? "" : ` in ${categoryOf(filter).label.toLowerCase()} dentistry`}.
      </p>

      <ul className="treatment-list">
        {visible.map((treatment) => (
          <li key={treatment.id} className={`treatment treatment--${treatment.category}`}>
            <span className="treatment__icon" aria-hidden="true">
              <Icon name={ICONS[treatment.category]} size={24} />
            </span>
            <div className="treatment__main">
              <p className="treatment__category">{categoryOf(treatment.category).label}</p>
              <h3 className="treatment__name">{treatment.name}</h3>
              <p className="treatment__summary">{treatment.summary}</p>
            </div>
            <dl className="treatment__meta">
              <div><dt>Time</dt><dd>{treatment.duration}</dd></div>
              <div><dt>From</dt><dd>{formatPrice(treatment.from)}{treatment.perUnit ? <span> {treatment.perUnit}</span> : null}</dd></div>
            </dl>
            <button type="button" className="btn btn--outline btn--small treatment__more" onClick={() => setOpenId(treatment.id)}>
              Details<span className="visually-hidden"> about {treatment.name}</span>
            </button>
          </li>
        ))}
      </ul>

      <Modal open={Boolean(active)} onClose={() => setOpenId(null)} labelledBy="treatment-dialog-title" className="modal--treatment">
        {active ? (
          <article className="treatment-detail">
            <p className={`treatment-detail__tag treatment-detail__tag--${active.category}`}>
              <Icon name={ICONS[active.category]} size={18} /> {categoryOf(active.category).label}
            </p>
            <h2 id="treatment-dialog-title">{active.name}</h2>
            <p className="treatment-detail__summary">{active.summary}</p>
            <dl className="treatment-detail__facts">
              <div><dt>Appointment</dt><dd>{active.duration}</dd></div>
              <div><dt>Visits</dt><dd>{active.visits}</dd></div>
              <div><dt>Illustrative price</dt><dd>From {formatPrice(active.from)}{active.perUnit ? ` ${active.perUnit}` : ""}</dd></div>
            </dl>
            <h3>What happens</h3>
            <ol className="treatment-detail__steps">
              {active.steps.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ol>
            <div className="treatment-detail__cols">
              <div>
                <h3>Often suits</h3>
                <p>{active.goodFor}</p>
              </div>
              <div>
                <h3>Afterwards</h3>
                <p>{active.aftercare}</p>
              </div>
            </div>
            <p className="treatment-detail__note">General information only. Your dentist will confirm whether this treatment suits you, and give you a written estimate, after an exam.</p>
            <div className="treatment-detail__actions">
              <Link to={`/book?treatment=${active.id}`} className="btn btn--coral">
                Request this treatment <Icon name="arrow" />
              </Link>
              {active.urgent ? (
                <a href={site.phoneHref} className="btn btn--outline">
                  <Icon name="phone" /> Call for today
                </a>
              ) : null}
            </div>
          </article>
        ) : null}
      </Modal>
    </div>
  );
}
