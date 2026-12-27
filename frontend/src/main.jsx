import ReactDOM from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import App from "./App.jsx";
import "./index.css";
import "react-toastify/dist/ReactToastify.css";

const updateMotionVisibility = () => {
  document.documentElement.toggleAttribute("data-motion-paused", document.hidden);
};
updateMotionVisibility();
document.addEventListener("visibilitychange", updateMotionVisibility);
if (import.meta.hot) import.meta.hot.dispose(() => document.removeEventListener("visibilitychange", updateMotionVisibility));

ReactDOM.createRoot(document.getElementById("root")).render(<App />);

if (import.meta.env.PROD && !Capacitor.isNativePlatform() && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}offline-shell.js`).catch(() => {});
  }, { once: true });
}
