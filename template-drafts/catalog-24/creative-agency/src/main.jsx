import {CatalogFrame} from './CatalogFrame.jsx';
import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App.jsx";
import "./styles/global.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter>
      <CatalogFrame><App /></CatalogFrame>
    </BrowserRouter>
  </React.StrictMode>,
);

import './catalog-final.css';
