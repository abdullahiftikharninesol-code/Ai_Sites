import React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Icon } from "../components/Icon.jsx";
import { Picture } from "../components/Picture.jsx";
import { Tabs } from "../components/Tabs.jsx";
import { team } from "../data/team.js";

function Profile({ person }) {
  const bookable = person.name.startsWith("Dr.") || person.credentials === "RDH";
  return (
    <article className="profile">
      <Picture image={person.portrait} sizes="(min-width: 960px) 300px, 60vw" className="profile__image" />
      <div className="profile__body">
        <p className="eyebrow">{person.role}</p>
        <h2 className="heading-2">{person.name}</h2>
        <p className="profile__credentials">{person.credentials}</p>
        {person.bio.map((paragraph) => (
          <p key={paragraph.slice(0, 24)}>{paragraph}</p>
        ))}
        <h3 className="heading-4">Areas of focus</h3>
        <ul className="tag-list">
          {person.expertise.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <dl className="profile__facts">
          <div>
            <dt>Languages</dt>
            <dd>{person.languages.join(", ")}</dd>
          </div>
          <div>
            <dt>In clinic</dt>
            <dd>{person.days}</dd>
          </div>
        </dl>
        {bookable ? (
          <Link to={`/book?clinician=${person.id}`} className="btn btn--coral">
            Request a visit with {person.name} <Icon name="arrow" />
          </Link>
        ) : (
          <Link to="/new-patients" className="btn btn--outline">
            Questions before booking? <Icon name="arrow" />
          </Link>
        )}
      </div>
    </article>
  );
}

export default function TeamPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("person");
  const current = team.some((person) => person.id === requested) ? requested : team[0].id;
  const tabs = team.map((person) => ({ id: person.id, label: person.name, person, content: <Profile person={person} /> }));

  return (
    <>
      <section className="page-hero page-hero--plain" aria-labelledby="team-page-title">
        <div className="page-hero__inner page-hero__inner--single">
          <p className="eyebrow">Our team</p>
          <h1 id="team-page-title" className="heading-1">Friendly faces, careful hands</h1>
          <p className="lede">Five people who will get to know you, explain every option and never rush a decision. Choose a team member to read their profile.</p>
          <p className="sample-flag">Sample profiles: names, credentials and biographies are fictional.</p>
        </div>
      </section>
      <section className="section section--tight" aria-labelledby="profiles-title">
        <h2 id="profiles-title" className="visually-hidden">Team profiles</h2>
        <Tabs
          label="Team members"
          idPrefix="team"
          orientation="vertical"
          className="team-tabs"
          tabs={tabs}
          value={current}
          onChange={(id) => setParams(id === team[0].id ? {} : { person: id }, { replace: true, preventScrollReset: true })}
          renderTab={(tab) => (
            <>
              <img className="team-tabs__avatar" src={tab.person.portrait.src} width="64" height="80" alt="" loading="lazy" />
              <span className="team-tabs__text">
                <span className="team-tabs__name">{tab.person.name}</span>
                <span className="team-tabs__role">{tab.person.role}</span>
              </span>
            </>
          )}
        />
      </section>
    </>
  );
}
