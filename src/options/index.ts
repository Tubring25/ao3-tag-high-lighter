import "../styles/extensionTheme.css";
import "./options.css";
import { LOG_PREFIX } from "../shared/constants";
import { isAndroid } from "../shared/platform";
import { startColorTheme } from "../shared/theme";
import { renderOptionsApp } from "./optionsApp";

startColorTheme();

const app = document.querySelector<HTMLDivElement>("#app");

if (app) {
  start(app).catch((error) => {
    console.error(`${LOG_PREFIX} Options init error:`, error);
  });
}

async function start(container: HTMLElement): Promise<void> {
  // Chrome builds fold this to false and drop the mobile chunk (D023).
  if (__AO3TH_TARGET__ === "firefox" && await isAndroid()) {
    const { renderMobileOptions } = await import("./mobile/mobileApp");
    await renderMobileOptions(container);
    return;
  }
  await renderOptionsApp(container);
}
