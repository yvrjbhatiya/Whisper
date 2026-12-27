export function panelLayout({ resting, available, measured, searching }) {
  const fallback = Math.max(280, Math.min(320, Math.round(resting * .4)));
  const preferred = measured || fallback;
  const height = Math.min(preferred, Math.max(120, resting - 165));
  const compact = Boolean(searching);
  const content = compact ? Math.min(120, Math.max(96, available - 152)) : height;
  return { content, offset: resting - content, compact };
}

let segmenter;
export function editSelection(value, start, end, insert) {
  if (!insert && start === end && start) {
    if (typeof Intl.Segmenter === "function") {
      segmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
      start = segmenter.segment(value).containing(start - 1).index;
    } else {
      start -= Array.from(value.slice(0, start)).pop().length;
    }
  }
  return { value: value.slice(0, start) + insert + value.slice(end), cursor: start + insert.length };
}
