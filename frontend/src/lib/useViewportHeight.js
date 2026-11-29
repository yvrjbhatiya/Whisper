import { useEffect } from "react";

/**
 * Keeps the app exactly as tall as the *visible* area, so the on-screen keyboard
 * never covers the message box.
 *
 * - Android Chrome / iOS Safari shrink the visual viewport when the keyboard opens,
 *   but not always the layout viewport (so 100vh / 100dvh stay too tall).
 * - iOS also scrolls the page upwards; we follow it with --app-top.
 *
 * Exposes two CSS variables on <html>: --app-h and --app-top (used by .h-app).
 */
export default function useViewportHeight() {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;

    const update = () => {
      const height = vv ? vv.height : window.innerHeight;
      const top = vv ? vv.offsetTop : 0;
      root.style.setProperty("--app-h", `${Math.round(height)}px`);
      root.style.setProperty("--app-top", `${Math.round(top)}px`);
    };

    update();
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);

    return () => {
      vv?.removeEventListener("resize", update);
      vv?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
      root.style.removeProperty("--app-h");
      root.style.removeProperty("--app-top");
    };
  }, []);
}
