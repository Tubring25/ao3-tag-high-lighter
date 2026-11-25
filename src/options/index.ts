import "../styles/extensionTheme.css";
import "./options.css";
import { LOG_PREFIX } from "../shared/constants";
import { startColorTheme } from "../shared/theme";
import { renderOptionsApp } from "./optionsApp";

startColorTheme();

const app = document.querySelector<HTMLDivElement>("#app");

if (app) {
  renderOptionsApp(app).catch((error) => {
    console.error(`${LOG_PREFIX} Options init error:`, error);
  });
}
