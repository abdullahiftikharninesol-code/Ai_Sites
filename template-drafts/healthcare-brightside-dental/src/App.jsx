import React from "react";
import { Route, Routes } from "react-router-dom";
import { SiteLayout } from "./components/SiteLayout.jsx";
import BookPage from "./pages/BookPage.jsx";
import HomePage from "./pages/HomePage.jsx";
import NewPatientsPage from "./pages/NewPatientsPage.jsx";
import NotFoundPage from "./pages/NotFoundPage.jsx";
import PricingPage from "./pages/PricingPage.jsx";
import TeamPage from "./pages/TeamPage.jsx";
import TreatmentsPage from "./pages/TreatmentsPage.jsx";

export default function App() {
  return (
    <SiteLayout>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/treatments" element={<TreatmentsPage />} />
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="/team" element={<TeamPage />} />
        <Route path="/new-patients" element={<NewPatientsPage />} />
        <Route path="/book" element={<BookPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </SiteLayout>
  );
}
