import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { isSystemEdge, swipeAxis, swipeOffset, swipeStep } from "../lib/filterSwipe";
import { motionAllowed, motionTiming, springOffsets } from "../lib/motion";

const translate = (fraction) => `translate3d(${fraction * 100}%, 0, 0)`;

function measurePill(bar, positions) {
  const node = bar?.querySelector("[data-active-pill]");
  const origin = node?.parentElement;
  if (!origin?.offsetWidth) return null;
  const slots = [...bar.querySelectorAll("[data-filter-id]")]
    .filter(tab => Object.hasOwn(positions, tab.dataset.filterId))
    .map(tab => ({
      slot: positions[tab.dataset.filterId], x: tab.offsetLeft - origin.offsetLeft,
      y: tab.offsetTop - origin.offsetTop, width: tab.offsetWidth / origin.offsetWidth,
    })).sort((a, b) => a.slot - b.slot);
  if (!slots.length) return null;
  const transform = offset => {
    const to = slots.find(tab => tab.slot >= -offset) ?? slots.at(-1);
    const from = slots[slots.indexOf(to) - 1] ?? to;
    const t = from === to ? 1 : Math.min(1, (-offset - from.slot) / (to.slot - from.slot));
    const mix = key => from[key] + (to[key] - from[key]) * t;
    return `translate3d(${mix("x")}px,${mix("y")}px,0) scaleX(${mix("width")})`;
  };
  return { node, transform };
}

function FilterPage({ id, active, offset, scrollPositions, renderPage }) {
  const ref = useRef(null);
  const initialScroll = useRef(scrollPositions.get(id) || 0);
  useLayoutEffect(() => {
    ref.current.scrollTop = initialScroll.current;
  }, [id, scrollPositions]);
  return (
    <section
      ref={ref}
      data-filter-page={id}
      aria-label="Conversations"
      aria-hidden={active ? undefined : true}
      inert={active ? undefined : ""}
      className="home-filter-page"
      style={{ left: `${offset * 100}%` }}
      onScroll={(event) => {
        if (active) scrollPositions.set(id, event.currentTarget.scrollTop);
      }}
    >
      {renderPage(id, ref, initialScroll.current)}
    </section>
  );
}

const HomeFilterPager = forwardRef(function HomeFilterPager({
  filters, filterBarRef, active, disabled, onChange, onDragStart, scrollPositions, renderPage,
}, ref) {
  const indicator = useRef(null);
  const viewport = useRef(null);
  const track = useRef(null);
  const gesture = useRef(null);
  const suppressClick = useRef(0);
  const [stage, setStage] = useState(null);
  const positions = stage?.positions || { [active]: 0 };

  useLayoutEffect(() => {
    const node = track.current;
    indicator.current = stage && measurePill(filterBarRef?.current, stage.positions);
    const pill = indicator.current;
    if (!stage) {
      node.style.transform = "";
      return undefined;
    }
    node.style.transform = translate(gesture.current?.offset ?? stage.offset);
    if (pill) pill.node.style.transform = pill.transform(gesture.current?.offset ?? stage.offset);
    const reset = () => { if (pill) pill.node.style.transform = ""; };
    if (!stage.target) return reset;
    if (!filters.includes(stage.target)) {
      setStage(null);
      return reset;
    }
    const end = translate(-stage.positions[stage.target]);
    if (!motionAllowed() || !node.animate) {
      node.style.transform = end;
      onChange(stage.target);
      setStage(null);
      return reset;
    }
    const offsets = springOffsets(stage.offset, -stage.positions[stage.target], stage.velocity);
    const options = { duration: motionTiming.snap, easing: "linear", fill: "forwards" };
    const run = node.animate(offsets.map(offset => ({ transform: translate(offset) })), options);
    const slide = pill?.node.animate(offsets.map(offset => ({ transform: pill.transform(offset) })), options);
    run.onfinish = () => {
      node.style.transform = end;
      onChange(stage.target);
      setStage(null);
    };
    return () => { run.cancel(); slide?.cancel(); reset(); };
  }, [stage, filters, filterBarRef, onChange]);

  useLayoutEffect(() => {
    if (!disabled) return;
    gesture.current = null;
    setStage(null);
  }, [disabled]);

  useImperativeHandle(ref, () => ({
    goTo(id) {
      if ((id === active && !stage) || !filters.includes(id)) return;
      if (!motionAllowed()) {
        gesture.current = null;
        setStage(null);
        onChange(id);
        return;
      }
      let offset = 0;
      let base = active;
      if (stage) {
        const matrix = getComputedStyle(track.current).transform;
        if (matrix !== "none") offset = new DOMMatrixReadOnly(matrix).m41 / viewport.current.clientWidth;
        base = Object.keys(positions).reduce((closest, page) =>
          Math.abs(positions[page] + offset) < Math.abs(positions[closest] + offset) ? page : closest);
        offset += positions[base];
      }
      gesture.current = null;
      if (base === id) {
        setStage({ positions: { [base]: 0, ...Object.fromEntries(Object.entries(positions)
          .filter(([page]) => page !== base)
          .map(([page, slot]) => [page, slot - positions[base]])) }, offset, target: id });
        return;
      }
      setStage({ positions: { [base]: 0, [id]: Math.sign(filters.indexOf(id) - filters.indexOf(base)) }, offset, target: id });
    },
  }));

  const down = (event) => {
    suppressClick.current = 0;
    if (gesture.current || disabled || event.button !== 0 || !event.isPrimary ||
        (event.pointerType !== "mouse" && isSystemEdge(event.clientX, window.innerWidth))) return;
    const width = event.currentTarget.clientWidth;
    if (!width) return;
    gesture.current = {
      pointer: event.pointerId, startX: event.clientX, startY: event.clientY,
      width, index: filters.indexOf(active),
      x: event.clientX, lastMove: event.timeStamp, velocity: 0, offset: 0, locked: false,
    };
  };

  const move = (event) => {
    const drag = gesture.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    if (event.pointerType === "mouse" && !event.buttons) {
      finish(event, true);
      return;
    }
    const dx = event.clientX - drag.startX;
    if (!drag.locked) {
      const axis = swipeAxis(dx, event.clientY - drag.startY);
      if (!axis) return;
      if (axis === "vertical" || disabled || onDragStart?.() === false) {
        gesture.current = null;
        return;
      }
      drag.locked = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      let base = active;
      if (stage) {
        const matrix = getComputedStyle(track.current).transform;
        const fraction = matrix === "none" ? 0 : new DOMMatrixReadOnly(matrix).m41 / drag.width;
        base = Object.keys(positions).reduce((best, id) =>
          Math.abs(positions[id] + fraction) < Math.abs(positions[best] + fraction) ? id : best);
        drag.startX -= (fraction + positions[base]) * drag.width;
      }
      drag.index = filters.indexOf(base);
      const pages = { [base]: 0 };
      if (drag.index > 0) pages[filters[drag.index - 1]] = -1;
      if (drag.index < filters.length - 1) pages[filters[drag.index + 1]] = 1;
      drag.pages = pages;
      setStage({ positions: pages, offset: 0 });
    }
    const dt = event.timeStamp - drag.lastMove;
    if (dt > 0 && event.clientX !== drag.x) {
      const latest = (event.clientX - drag.x) / dt;
      drag.velocity = dt > 80 ? latest : .7 * latest + .3 * drag.velocity;
      drag.lastMove = event.timeStamp;
      drag.x = event.clientX;
    }
    drag.offset = motionAllowed() ? swipeOffset(event.clientX - drag.startX, drag.width, drag.index > 0, drag.index < filters.length - 1) : 0;
    const pill = indicator.current;
    if (pill) pill.node.style.transform = pill.transform(drag.offset);
    const transform = translate(drag.offset);
    if (track.current.style.transform !== transform) track.current.style.transform = transform;
  };

  const finish = (event, cancelled = false) => {
    const drag = gesture.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    gesture.current = null;
    if (!drag.locked) return;
    suppressClick.current = performance.now() + 350;
    const step = cancelled ? 0 : swipeStep(event.clientX - drag.startX, drag.width,
      event.timeStamp - drag.lastMove < 90 ? drag.velocity : 0);
    const target = filters[drag.index + step] ?? filters[drag.index];
    const velocity = !cancelled && event.timeStamp - drag.lastMove < 90 ? 1000 * drag.velocity / drag.width : 0;
    setStage({ positions: drag.pages, offset: drag.offset, target, velocity });
  };

  return (
    <div
      ref={viewport}
      className="home-filter-pager"
      data-swipe={!disabled}
      data-dragging={Boolean(stage && !stage.target)}
      onPointerDownCapture={down}
      onPointerMoveCapture={move}
      onPointerUpCapture={finish}
      onPointerCancelCapture={(event) => finish(event, true)}
      onLostPointerCapture={(event) => {
        if (event.target === event.currentTarget) finish(event, true);
      }}
      onClickCapture={(event) => {
        if (event.detail && performance.now() < suppressClick.current) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <div className="home-filter-track" ref={track}>
        {Object.entries(positions).map(([id, offset]) => (
          <FilterPage key={id} id={id} offset={offset} active={id === active} scrollPositions={scrollPositions} renderPage={renderPage} />
        ))}
      </div>
    </div>
  );
});

export default HomeFilterPager;
