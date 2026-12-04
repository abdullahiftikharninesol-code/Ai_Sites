import {CatalogFrame} from './CatalogFrame.jsx';
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App.jsx";
import "./styles.css";
import "./fixes.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode><BrowserRouter><CatalogFrame><App /></CatalogFrame></BrowserRouter></React.StrictMode>,
);

import './catalog-final.css';
