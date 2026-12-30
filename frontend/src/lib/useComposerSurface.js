import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Keyboard } from "@capacitor/keyboard";
import { motionAllowed } from "./motion";
import { viewportHeight } from "./useViewportHeight";
import { panelLayout } from "./composerLayout";

const android = Capacitor.getPlatform() === "android";
const custom = (mode) => mode === "emoji" || mode === "attachments";
const remembered = new Map();

export default function useComposerSurface(composer, input, mobile) {
  const slot = useRef(null);
  const [surface, setSurface] = useState({ mode: "none", panel: null, motion: "follow" });
  const current = useRef(surface);
  const restoreKeyboard = useRef(false);
  const metrics = useRef({ width: 0, resting: 0, covered: 0, ime: 0, visible: false });
  const update = useCallback((mode, panel, motion, tab = 0, search = false) => {
    const previous = current.current;
    if (mode === previous.mode && panel === previous.panel && motion === previous.motion &&
        tab === previous.tab && search === previous.search) return;
    current.current = { mode, panel, motion, tab, search, direction: Math.sign(tab - (previous.tab ?? 0)) };
    setSurface(current.current);
  }, []);

  const measure = useCallback(() => {
    const node = slot.current;
    if (!node || !composer.current) return;
    const view = android ? null : window.visualViewport;
    if (view && view.scale !== 1) return;
    const width = window.innerWidth;
    const available = Math.round(viewportHeight() - (parseFloat(getComputedStyle(composer.current).paddingBottom) || 0));
    const m = metrics.current;
    const { mode, panel } = current.current;
    const focused = document.activeElement;
    const searching = current.current.search;
    const typing = focused === input.current || searching;
    if (width !== m.width) {
      m.width = width;
      m.resting = available;
      m.ime = 0;
      m.covered = 0;
    }
    if (!mobile || available >= m.resting || (!typing && !m.visible && !m.covered && !m.ime)) {
      m.resting = available;
    }
    const reduction = m.resting - available;
    if (reduction > 80 && typing && !m.hiding && !panel && (!android || m.visible)) {
      if (remembered.size > 4) remembered.clear();
      remembered.set(width, reduction);
    }
    const wasCovered = m.covered;
    m.covered = reduction > 0 && (m.covered || typing || m.visible || m.ime) ? reduction : 0;

    if (!panel) return;
    const reserved = remembered.get(width) || m.ime;
    if (mode === "keyboard" && m.covered > 0 &&
        (android ? m.visible && !m.hiding : reserved > 0 && m.covered >= reserved - 2)) {
      remembered.set(width, m.covered);
      update("keyboard", null, "follow");
      return;
    }
    if (wasCovered !== m.covered) node.dataset.motion = "follow";
    const layout = panelLayout({
      resting: m.resting, available, measured: reserved, searching,
    });
    const offset = layout.offset + "px";
    const size = layout.content + "px";
    const compact = String(layout.compact || layout.content < 225);
    if (node.style.getPropertyValue("--panel-offset") !== offset) node.style.setProperty("--panel-offset", offset);
    if (node.style.getPropertyValue("--panel-size") !== size) node.style.setProperty("--panel-size", size);
    if (node.dataset.compact !== compact) node.dataset.compact = compact;
    if (node.dataset.searching !== String(layout.compact)) node.dataset.searching = String(layout.compact);
  }, [composer, input, mobile, update]);

  const dismissKeyboard = useCallback(() => {
    const active = document.activeElement;
    if (active === input.current || slot.current?.contains(active)) active?.blur();
    if (android) Keyboard.hide().catch(() => {});
  }, [input]);

  const close = useCallback(() => {
    const { panel, mode } = current.current;
    update("none", custom(mode) ? panel : null, "close");
    dismissKeyboard();
  }, [dismissKeyboard, update]);

  const openPanel = (mode, tab = 0) => {
    const m = metrics.current;
    const motion = custom(current.current.mode) ? slot.current.dataset.motion
      : m.covered || m.visible || m.ime ? "follow" : "open";
    update(mode, mode, motion, tab);
    dismissKeyboard();
  };

  const openSearch = (tab) => update("emoji", "emoji", "follow", tab, true);
  const switchTab = (tab) => update("emoji", "emoji", "follow", tab);

  const exitSearch = useCallback(() => {
    const { search, tab } = current.current;
    if (!search) return false;
    update("emoji", "emoji", "follow", tab);
    dismissKeyboard();
    return true;
  }, [update, dismissKeyboard]);

  const focusInput = () => {
    const { mode, panel } = current.current;
    if (mode === "keyboard") return;
    const follow = mobile && custom(mode) && (android || remembered.has(window.innerWidth));
    update("keyboard", panel, follow ? "follow" : "close", current.current.tab);
  };

  const showKeyboard = () => {
    input.current?.focus({ preventScroll: true });
    if (android) Keyboard.show().catch(() => {});
  };

  const toggleAttachments = () => {
    const { mode } = current.current;
    if (mode === "attachments") {
      if (restoreKeyboard.current) showKeyboard();
      else close();
      return;
    }
    const { visible, covered, ime, hiding } = metrics.current;
    restoreKeyboard.current = mode === "keyboard" && !hiding && (visible || covered > 80 || ime > 0);
    openPanel("attachments");
  };

  const blurInput = () => {
    if (current.current.mode === "keyboard") update("none", null, "follow");
  };

  useLayoutEffect(() => {
    const node = slot.current;
    const { panel, motion } = surface;
    node.dataset.motion = motionAllowed() ? motion : "follow";
    node.dataset.expanded = String(Boolean(panel && motion !== "close"));
    measure();
    if (motion !== "close" || !panel) return;
    const finished = node.getAnimations?.().map((animation) => animation.finished) || [];
    Promise.allSettled(finished).then(() => {
      if (slot.current && current.current === surface) update(surface.mode, null, "follow");
    });
  }, [surface, measure, update]);

  useLayoutEffect(() => {
    const m = metrics.current;
    let active = true;
    const onResize = () => measure();
    const onHardwareKey = (event) => {
      if (event.target === input.current && current.current.mode === "keyboard" &&
          current.current.panel && !m.covered && !m.ime) update("keyboard", null, "follow");
    };
    const onKeyboard = (event, height) => {
      if (!active) return;
      if (event === "keyboardWillShow" || event === "keyboardWillHide") {
        m.hiding = event === "keyboardWillHide";
        m.visible = false;
      }
      if (height > 0) m.ime = height;
      if (event === "keyboardDidShow") {
        m.visible = true;
        m.hiding = false;
        if (custom(current.current.mode) && !document.activeElement?.matches("textarea, input")) dismissKeyboard();
      }
      if (event === "keyboardDidHide") {
        m.visible = false;
        m.hiding = false;
        m.ime = 0;
      }
      measure();
    };
    const subscriptions = android ? ["keyboardWillShow", "keyboardDidShow", "keyboardWillHide", "keyboardDidHide"]
      .map((event) => Keyboard.addListener(event, (info) => onKeyboard(event, info?.keyboardHeight))) : [];
    window.addEventListener("whisper:viewport-resize", onResize);
    window.addEventListener("keydown", onHardwareKey);

    return () => {
      active = false;
      window.removeEventListener("whisper:viewport-resize", onResize);
      window.removeEventListener("keydown", onHardwareKey);
      subscriptions.forEach((handle) => handle.then((listener) => listener.remove()).catch(() => {}));
    };
  }, [measure, dismissKeyboard, input, update]);

  useLayoutEffect(() => {
    if (surface.mode === "none") return;
    const back = () => {
      if (exitSearch()) return true;
      const m = metrics.current;
      if (!custom(current.current.mode) && !m.visible && !m.covered && !m.ime && !current.current.panel) return false;
      close();
      return true;
    };
    const outside = (event) => {
      if (custom(current.current.mode) && !composer.current?.contains(event.target) &&
          !event.target.closest('[role="dialog"]')) close();
    };
    const escape = (event) => {
      if (event.key === "Escape" && !event.defaultPrevented && custom(current.current.mode)) {
        event.preventDefault();
        if (!exitSearch()) close();
      }
    };
    window.__whisperCloseComposerPicker = back;
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      if (window.__whisperCloseComposerPicker === back) delete window.__whisperCloseComposerPicker;
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [surface.mode, close, composer, exitSearch]);

  return { ...surface, slot, close, openPanel, toggleAttachments, switchTab, openSearch, exitSearch, focusInput, blurInput, showKeyboard };
}
