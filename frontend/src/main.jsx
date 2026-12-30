import ReactDOM from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import App from "./App.jsx";
import { finishNavigation } from "./lib/screenMotion";
import { motionTiming } from "./lib/motion";
import "./index.css";
import "react-toastify/dist/ReactToastify.css";

for (const [name, value] of Object.entries(motionTiming)) {
  document.documentElement.style.setProperty("--motion-" + name, typeof value === "number" ? value + "ms" : value);
}
const updateMotionVisibility = () => {
  if (document.hidden) finishNavigation();
  document.documentElement.toggleAttribute("data-motion-paused", document.hidden);
};
updateMotionVisibility();
document.addEventListener("visibilitychange", updateMotionVisibility);
if (import.meta.hot) import.meta.hot.dispose(() => document.removeEventListener("visibilitychange", updateMotionVisibility));

ReactDOM.createRoot(document.getElementById("root")).render(<App />);

if (import.meta.env.PROD && (import.meta.env.MODE !== "mls-stage" || location.hostname === "127.0.0.1") &&
    !Capacitor.isNativePlatform() && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}offline-shell.js`).catch(() => {});
  }, { once: true });
}
