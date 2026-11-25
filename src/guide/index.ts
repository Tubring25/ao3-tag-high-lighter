import "../styles/extensionTheme.css";
import "./guide.css";
import { LOG_PREFIX } from "../shared/constants";
import { startColorTheme } from "../shared/theme";
import { renderGuideApp } from "./guideApp";

startColorTheme();

const app = document.querySelector<HTMLDivElement>("#app");

if (app) {
  renderGuideApp(app).catch((error) => {
    console.error(`${LOG_PREFIX} Guide init error:`, error);
  });
}
