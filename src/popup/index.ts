import "../styles/extensionTheme.css";
import "./popup.css";
import { LOG_PREFIX } from "../shared/constants";
import { startColorTheme } from "../shared/theme";
import { renderPopupApp } from "./popupApp";

startColorTheme();

const app = document.querySelector<HTMLDivElement>("#app");

if (app) {
  renderPopupApp(app).catch((error) => {
    console.error(`${LOG_PREFIX} Popup init error:`, error);
  });
}
