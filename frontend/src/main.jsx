import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import { applyTheme, savedTheme } from './theme.js';
import { startI18n } from './i18n.js';

applyTheme(savedTheme()); // NEW (SRS LAF-03): keep the light / dark choice after reload

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

startI18n(); // NEW (SRS UH-03): English / Thai / Chinese
