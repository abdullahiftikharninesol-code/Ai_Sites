import React from "react";
import { Route, Routes } from "react-router-dom";
import { SiteLayout } from "./components/SiteLayout.jsx";
import HomePage from "./pages/HomePage.jsx";
import MenusPage from "./pages/MenusPage.jsx";
import StoryPage from "./pages/StoryPage.jsx";
import PrivateDiningPage from "./pages/PrivateDiningPage.jsx";
import ReservationsPage from "./pages/ReservationsPage.jsx";
import VisitPage from "./pages/VisitPage.jsx";

export default function App() {
  return (
    <SiteLayout>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/menus" element={<MenusPage />} />
        <Route path="/story" element={<StoryPage />} />
        <Route path="/private-dining" element={<PrivateDiningPage />} />
        <Route path="/reservations" element={<ReservationsPage />} />
        <Route path="/visit" element={<VisitPage />} />
        <Route path="*" element={<HomePage />} />
      </Routes>
    </SiteLayout>
  );
}
