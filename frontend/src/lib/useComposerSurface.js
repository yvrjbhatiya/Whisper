import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { Keyboard } from "@capacitor/keyboard";
import { motionAllowed } from "./motion";
import { viewportHeight } from "./useViewportHeight";
import { panelLayout } from "./composerLayout";

const android = Capacitor.getPlatform() === "android";
const insets = android && Capacitor.isPluginAvailable("ComposerInsets") ? registerPlugin("ComposerInsets") : null;
const custom = (mode) => mode === "emoji" || mode === "attachments";
const remembered = new Map();
const heightKey = "whisper:keyboard-size";

function savedHeight(width) {
  try {
    const size = JSON.parse(localStorage.getItem(heightKey));
    if (size?.width === width && Number.isInteger(size.height) && size.height > 80 && size.height < window.innerHeight) {
      return size.height;
    }
  } catch { /* Storage can be unavailable. */ }
  return 0;
}

export default function useComposerSurface(composer, input, mobile, enabled = true) {
  const slot = useRef(null);
  const pickerBack = useRef(null);
  const [surface, setSurface] = useState({ mode: "none", panel: null, motion: "follow" });
  const current = useRef(surface);
  const restoreKeyboard = useRef(false);
  const metrics = useRef({ width: 0, resting: 0, covered: 0, ime: 0, visible: false });
  const holdTimeline = useCallback(() => {
    slot.current?.closest(".h-app")?.dispatchEvent(new Event("whisper:composer-resize"));
  }, []);
  const update = useCallback((mode, panel, motion, tab = 0, search = false, expanded) => {
    const previous = current.current;
    const tall = custom(mode) && (expanded ?? (mode === previous.mode && Boolean(previous.tall)));
    if (mode === previous.mode && panel === previous.panel && motion === previous.motion &&
        tab === previous.tab && search === previous.search && tall === previous.tall) return;
    if (mode !== previous.mode || search !== previous.search || tall !== previous.tall) holdTimeline();
    current.current = { mode, panel, motion, tab, search, tall, direction: Math.sign(tab - (previous.tab ?? 0)) };
    setSurface(current.current);
  }, [holdTimeline]);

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
      if (!m.overlay) m.ime = 0;
      m.covered = 0;
    }
    const wasCovered = m.covered;
    if (m.overlay) {
      m.resting = available;
      m.covered = Math.max(0, m.ime - m.navigation);
      const switching = custom(mode) && !searching && node.dataset.expanded !== "true";
      if (!switching && node.style.getPropertyValue("--ime-space") !== m.covered + "px") {
        node.style.setProperty("--ime-space", m.covered + "px");
      }
      if ((m.visible || m.showing) && !m.hiding && m.covered > 80 && remembered.get(width) !== m.covered) {
        if (remembered.size > 4) remembered.clear();
        remembered.set(width, m.covered);
        try { localStorage.setItem(heightKey, JSON.stringify({ width, height: m.covered })); } catch { /* Memory only. */ }
      }
    } else {
      if (!mobile || available >= m.resting || (!typing && !m.visible && !m.covered && !m.ime)) {
        m.resting = available;
      }
      const reduction = m.resting - available;
      if (reduction > 80 && typing && !m.hiding && !panel && (!android || m.visible)) {
        if (remembered.size > 4) remembered.clear();
        remembered.set(width, reduction);
      }
      m.covered = reduction > 0 && (m.covered || typing || m.visible || m.ime) ? reduction : 0;
    }

    if (!panel) return;
    const reserved = m.overlay ? m.covered || remembered.get(width) || savedHeight(width) : remembered.get(width) || m.ime;
    if (mode === "keyboard" && m.covered > 0 &&
        (android ? m.visible && !m.hiding : reserved > 0 && m.covered >= reserved - 2)) {
      remembered.set(width, m.covered);
      update("keyboard", null, "follow");
      return;
    }
    if (wasCovered !== m.covered) node.dataset.motion = "follow";
    const layout = panelLayout({
      resting: m.resting, available: m.overlay ? available - m.covered : available, measured: reserved, searching,
    });
    const offset = layout.offset + "px";
    const size = (m.overlay && !searching && reserved ? Math.min(available - 64, reserved) : layout.content) + "px";
    const tallSize = Math.round(Math.min(m.resting * (panel === "attachments" ? .82 : .71), m.resting - 150)) + "px";
    if (node.style.getPropertyValue("--picker-max") !== tallSize) node.style.setProperty("--picker-max", tallSize);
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
    update("none", custom(mode) ? panel : null, custom(mode) ? "close" : "follow");
    dismissKeyboard();
  }, [dismissKeyboard, update]);

  const openPanel = (mode, tab = 0) => {
    const m = metrics.current;
    if (m.overlay) {
      m.visible = false;
      delete slot.current.dataset.imeMotion;
    }
    const motion = custom(current.current.mode) ? (current.current.tall ? "snap" : "follow")
      : m.covered || m.visible || m.ime ? "follow" : "open";
    update(mode, mode, motion, tab);
    dismissKeyboard();
  };

  const openSearch = (tab) => update("emoji", "emoji", "follow", tab, true);
  const switchTab = (tab) => update("emoji", "emoji", "follow", tab);
  const resizePicker = useCallback(tall => {
    const state = current.current;
    if (custom(state.mode) && !state.search) update(state.mode, state.mode, "snap", state.tab, false, tall);
  }, [update]);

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
    update("keyboard", panel, !panel || follow ? "follow" : "close", current.current.tab);
  };

  const showKeyboard = () => {
    input.current?.focus({ preventScroll: true });
    if (android && !metrics.current.overlay) Keyboard.show().catch(() => {});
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
    // A tab tap during expansion should not cancel the in-flight height change.
    const continuing = panel && node.dataset.expanded === "true" &&
      node.dataset.picker === "normal" && motion === "follow" && !surface.search &&
      custom(surface.mode) && node.dataset.motion === "open";
    if (!continuing) node.dataset.motion = motionAllowed() ? motion : "follow";
    node.dataset.expanded = String(Boolean(panel && motion !== "close"));
    measure();
    if (motion !== "close" || !panel) return;
    const finished = node.getAnimations?.().map((animation) => animation.finished) || [];
    Promise.allSettled(finished).then(() => {
      if (slot.current && current.current === surface) update(surface.mode, null, "follow");
    });
  }, [surface, measure, update]);

  useLayoutEffect(() => {
    if (!insets || !enabled) return;
    const m = metrics.current;
    const node = slot.current;
    let revision = 0;
    let requested;
    const configure = (enable, refresh = false) => {
      if (!refresh && requested === enable) return;
      requested = enable;
      const version = ++revision;
      const events = m.events;
      insets.configure({ enabled: enable }).then(result => {
        if (version !== revision) return;
        m.overlay = result.enabled;
        m.navigation = result.navigation || 0;
        if (m.events === events) {
          m.ime = result.keyboard || 0;
          m.visible = m.ime > 0;
          m.hiding = false;
        }
        if (m.overlay) node.dataset.overlay = "true";
        else {
          delete node.dataset.overlay;
          node.style.removeProperty("--ime-space");
        }
        measure();
      }).catch(() => { if (version === revision) requested = undefined; });
    };
    const syncFocus = () => {
      const target = document.activeElement;
      configure(!target?.matches("input, textarea, [contenteditable=true]") ||
        target === input.current || node.contains(target));
    };
    const refresh = () => { if (requested && m.overlay && !document.hidden) configure(true, true); };
    syncFocus();
    document.addEventListener("focusin", syncFocus);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("resize", refresh);
    return () => {
      revision++;
      document.removeEventListener("focusin", syncFocus);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("resize", refresh);
      if (requested) insets.configure({ enabled: false }).catch(() => {});
      m.overlay = false;
      m.ime = m.covered = 0;
      m.visible = m.hiding = m.showing = false;
      delete node.dataset.overlay;
      delete node.dataset.imeMotion;
      node.style.removeProperty("--ime-space");
    };
  }, [enabled, input, measure]);

  useLayoutEffect(() => {
    if (insets && !enabled) return;
    const m = metrics.current;
    let active = true;
    const onResize = () => measure();
    const onHardwareKey = (event) => {
      if (event.target === input.current && current.current.mode === "keyboard" &&
          current.current.panel && !m.covered && !m.ime) update("keyboard", null, "follow");
    };
    const onKeyboard = (event, height) => {
      if (!active) return;
      m.events = (m.events || 0) + 1;
      if (m.overlay && event === "keyboardDidHide" && m.showing) return;
      m.showing = event === "keyboardWillShow";
      if (event === "keyboardWillShow" || event === "keyboardWillHide") {
        m.hiding = event === "keyboardWillHide";
        m.visible = false;
        if (m.overlay) {
          holdTimeline();
          const node = slot.current;
          if (node && !current.current.panel && motionAllowed()) {
            node.dataset.imeMotion = m.hiding ? "hide" : "show";
          }
          if (m.hiding) m.ime = 0;
        }
      } else if (m.overlay && slot.current) {
        delete slot.current.dataset.imeMotion;
      }
      if (height > 0 && (m.showing || event === "keyboardDidShow")) m.ime = height;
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
  }, [enabled, measure, dismissKeyboard, input, update, holdTimeline]);

  useLayoutEffect(() => {
    if (surface.mode === "none") return;
    const back = () => {
      if (pickerBack.current?.() || exitSearch()) return true;
      if (current.current.tall) {
        resizePicker(false);
        return true;
      }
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
        back();
      }
    };
    window.__whisperCloseComposerPicker = back;
    document.addEventListener("click", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      if (window.__whisperCloseComposerPicker === back) delete window.__whisperCloseComposerPicker;
      document.removeEventListener("click", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [surface.mode, close, composer, exitSearch, resizePicker]);

  return { ...surface, slot, pickerBack, close, openPanel, toggleAttachments, switchTab, openSearch, exitSearch, focusInput, blurInput, showKeyboard, resizePicker, holdTimeline };
}
