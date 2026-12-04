import React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Accordion } from "../components/Accordion.jsx";
import { Icon } from "../components/Icon.jsx";
import { Tabs } from "../components/Tabs.jsx";
import { carePlan, insuranceNotes, insuranceSteps, paymentFaqs, paymentOptions, priceGroups } from "../data/pricing.js";
import { formatPrice } from "../data/treatments.js";

function PricesPanel() {
  return (
    <div className="prices">
      {priceGroups.map((group) => (
        <div key={group.id} className={`price-group price-group--${group.id}`}>
          <h3 className="price-group__title">{group.label}</h3>
          <table className="price-table">
            <caption className="visually-hidden">{group.label} treatments: illustrative starting prices</caption>
            <thead>
              <tr>
                <th scope="col">Treatment</th>
                <th scope="col">Visits</th>
                <th scope="col">From</th>
              </tr>
            </thead>
            <tbody>
              {group.rows.map((row) => (
                <tr key={row.id}>
                  <th scope="row">{row.name}</th>
                  <td>{row.visits}</td>
                  <td className="price-table__price">
                    {formatPrice(row.from)}
                    {row.perUnit ? <span> {row.perUnit}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

function InsurancePanel() {
  return (
    <div className="insurance">
      <ol className="insurance__steps">
        {insuranceSteps.map((step, index) => (
          <li key={step.title}>
            <span className="insurance__number" aria-hidden="true">{index + 1}</span>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
          </li>
        ))}
      </ol>
      <div className="insurance__notes">
        <h3 className="heading-4">Good to know</h3>
        <ul>
          {insuranceNotes.map((note) => (
            <li key={note}>
              <Icon name="check" size={18} /> {note}
            </li>
          ))}
        </ul>
        <p className="fine-print">This template does not connect to any insurer or claims system. Replace this section with the plans your practice actually works with.</p>
      </div>
    </div>
  );
}

function PaymentPanel() {
  return (
    <div className="payment">
      <ul className="payment__options">
        {paymentOptions.map((option) => (
          <li key={option.title}>
            <h3>{option.title}</h3>
            <p>{option.text}</p>
          </li>
        ))}
      </ul>
      <aside className="care-plan" aria-labelledby="care-plan-title">
        <p className="eyebrow eyebrow--light">No insurance?</p>
        <h3 id="care-plan-title">{carePlan.name}</h3>
        <p className="care-plan__price">
          <span>${carePlan.price}</span> {carePlan.period}
        </p>
        <ul>
          {carePlan.includes.map((item) => (
            <li key={item}>
              <Icon name="check" size={18} /> {item}
            </li>
          ))}
        </ul>
        <p className="care-plan__note">{carePlan.note}</p>
        <Link to="/book?treatment=checkup" className="btn btn--coral btn--block">
          Ask about the plan
        </Link>
      </aside>
    </div>
  );
}

const TABS = [
  { id: "prices", label: "Treatment prices", content: <PricesPanel /> },
  { id: "insurance", label: "Insurance", content: <InsurancePanel /> },
  { id: "payment", label: "Ways to pay", content: <PaymentPanel /> },
];

export default function PricingPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab");
  const tab = TABS.some((item) => item.id === requested) ? requested : "prices";

  return (
    <>
      <section className="page-hero page-hero--plain" aria-labelledby="pricing-title">
        <div className="page-hero__inner page-hero__inner--single">
          <p className="eyebrow">Pricing & insurance</p>
          <h1 id="pricing-title" className="heading-1">Clear prices, before anything begins</h1>
          <p className="lede">Every treatment starts with a written estimate. The figures below are illustrative starting prices for this sample practice, so you can see how costs are presented.</p>
          <ul className="pricing-promises">
            <li><Icon name="check" size={18} /> Written estimate first</li>
            <li><Icon name="check" size={18} /> No charge for time to decide</li>
            <li><Icon name="check" size={18} /> Help with insurance paperwork</li>
          </ul>
        </div>
      </section>

      <section className="section section--tight" aria-labelledby="pricing-tabs-title">
        <h2 id="pricing-tabs-title" className="visually-hidden">Prices, insurance and payment</h2>
        <Tabs label="Pricing information" idPrefix="pricing" tabs={TABS} value={tab} onChange={(id) => setParams(id === "prices" ? {} : { tab: id }, { replace: true, preventScrollReset: true })} className="tabs--pills" />
      </section>

      <section className="section faq-section" aria-labelledby="payment-faq-title">
        <div className="faq-section__intro">
          <p className="eyebrow">Questions</p>
          <h2 id="payment-faq-title" className="heading-2">Paying for your care</h2>
          <p>Still unsure? Sofía, our treatment coordinator, can talk you through an estimate before you book.</p>
        </div>
        <Accordion items={paymentFaqs} />
      </section>
    </>
  );
}
