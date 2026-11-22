import "./style.css";
import { startRouter } from "./router";
import { renderScreen } from "./screens";

const app = document.getElementById("app");
if (!app) throw new Error("#app is missing");

startRouter((route) => {
  app.replaceChildren(renderScreen(route));
});
