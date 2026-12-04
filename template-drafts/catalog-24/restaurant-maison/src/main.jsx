import './illustration-notice.css';
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App.jsx";
import "./styles/fonts.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/layout.css";
import "./styles/components.css";
import "./styles/pages.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter>
      <><App /><aside className="illustration-notice">An illustrated restaurant concept. Menu, venue and reservation requests are demonstration content.</aside></>
    </BrowserRouter>
  </React.StrictMode>,
);
