import { useLayoutEffect } from "react";
import { Capacitor } from "@capacitor/core";

const nativeResize = Capacitor.getPlatform() === "android";

export function viewportHeight() {
  return Math.round(nativeResize ? window.innerHeight : window.visualViewport?.height ?? window.innerHeight);
}

export default function useViewportHeight() {
  useLayoutEffect(() => {
    const view = nativeResize ? null : window.visualViewport;
    const root = document.documentElement;
    let height, width, top;
    const update = () => {
      const nextHeight = viewportHeight();
      const nextTop = Math.round(view?.offsetTop || 0);
      const resized = height !== nextHeight || width !== window.innerWidth;
      if (!nativeResize && height !== nextHeight) root.style.setProperty("--app-h", nextHeight + "px");
      if (top !== nextTop) root.style.setProperty("--app-top", nextTop + "px");
      height = nextHeight;
      width = window.innerWidth;
      top = nextTop;
      if (resized) window.dispatchEvent(new Event("whisper:viewport-resize"));
    };
    update();
    view?.addEventListener("resize", update);
    view?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      view?.removeEventListener("resize", update);
      view?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      root.style.removeProperty("--app-h");
      root.style.removeProperty("--app-top");
    };
  }, []);
}
