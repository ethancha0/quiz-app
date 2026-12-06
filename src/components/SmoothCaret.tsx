// A Word-style caret for an <input> or <textarea>: the native caret is hidden and this bar
// glides to each new cursor position instead of jumping. Render it as a sibling of the field,
// inside a positioned ancestor (it is placed relative to its offsetParent).
//
// The caret position is measured with an off-screen "mirror" div that copies the field's text
// styles and holds the text up to the cursor, followed by a marker span. Falls back to the
// native caret while text is selected and during IME composition. It runs even when the OS
// asks for reduced motion: the glide is short and the user chose to keep it.

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

type Field = HTMLInputElement | HTMLTextAreaElement;

const COPIED = [
  "boxSizing", "width", "fontFamily", "fontSize", "fontWeight", "fontStyle", "fontVariant", "fontStretch",
  "letterSpacing", "wordSpacing", "textTransform", "textIndent", "textAlign", "lineHeight", "tabSize",
  "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "borderStyle", "direction",
] as const;

function measure(el: Field, mirror: HTMLDivElement, marker: HTMLSpanElement) {
  const cs = getComputedStyle(el);
  const s = mirror.style;
  for (const p of COPIED) s[p] = cs[p];
  const multiline = el instanceof HTMLTextAreaElement;
  s.whiteSpace = multiline ? "pre-wrap" : "pre";
  s.overflowWrap = multiline ? "break-word" : "normal";
  // Border widths come from the computed style: Chrome's clientLeft/clientTop on a text
  // <input> include its padding, not just the border.
  const bl = parseFloat(cs.borderLeftWidth) || 0;
  const br = parseFloat(cs.borderRightWidth) || 0;
  const bt = parseFloat(cs.borderTopWidth) || 0;
  const bb = parseFloat(cs.borderBottomWidth) || 0;
  // A textarea's scrollbar narrows the text area: clientWidth leaves it out.
  if (multiline) s.width = el.clientWidth + bl + br + "px";

  const pos = el.selectionStart ?? el.value.length;
  mirror.textContent = el.value.slice(0, pos);
  marker.textContent = "​";
  mirror.appendChild(marker);
  return { x: marker.offsetLeft + bl, y: marker.offsetTop + bt, h: marker.offsetHeight, top: bt, bottom: el.offsetHeight - bb };
}

export function SmoothCaret({ target }: { target: RefObject<Field> }) {
  const caret = useRef<HTMLSpanElement>(null);
  const schedule = useRef<() => void>(() => {});

  useEffect(() => {
    const el = target.current;
    const bar = caret.current;
    if (!el || !bar) return;

    const mirror = document.createElement("div");
    mirror.setAttribute("aria-hidden", "true");
    Object.assign(mirror.style, { position: "absolute", top: "0", left: "-9999px", visibility: "hidden", overflow: "hidden" });
    const marker = document.createElement("span");
    document.body.appendChild(mirror);

    let frame = 0;
    let composing = false;
    let shown = false;
    let last = "";

    const hide = () => {
      shown = false;
      last = "";
      bar.style.opacity = "0";
      bar.classList.remove("on");
    };

    const update = () => {
      frame = 0;
      el.classList.toggle("smooth-caret-host", !composing);
      if (composing || document.activeElement !== el || el.selectionStart !== el.selectionEnd) return hide();

      const m = measure(el, mirror, marker);
      const x = m.x - el.scrollLeft;
      const y = m.y - el.scrollTop;
      // Scrolled out of the visible text area: hide rather than draw over the border.
      if (y + m.h <= m.top || y >= m.bottom || x < 0 || x > el.offsetWidth) return hide();

      const host = bar.offsetParent;
      const hostRect = host ? host.getBoundingClientRect() : { left: 0, top: 0 };
      const r = el.getBoundingClientRect();
      const left = r.left - hostRect.left - (host?.clientLeft ?? 0) + x - 1;
      const top = r.top - hostRect.top - (host?.clientTop ?? 0) + y;
      const key = `${left}|${top}|${m.h}`;
      if (key === last && shown) return;
      last = key;

      // Appearing (focus) snaps into place; moving while visible glides.
      bar.style.transition = shown ? "" : "none";
      bar.style.transform = `translate(${left}px, ${top}px)`;
      bar.style.height = m.h + "px";
      bar.style.opacity = "1";
      // Restart the blink so the caret stays solid while typing, like Word.
      bar.classList.remove("on");
      void bar.offsetWidth;
      bar.classList.add("on");
      shown = true;
    };

    const later = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    schedule.current = later;

    const onCompStart = () => {
      composing = true;
      later();
    };
    const onCompEnd = () => {
      composing = false;
      later();
    };

    const fieldEvents = ["input", "focus", "blur", "keydown", "keyup", "mousedown", "mouseup", "select", "scroll"];
    fieldEvents.forEach((t) => el.addEventListener(t, later));
    el.addEventListener("compositionstart", onCompStart);
    el.addEventListener("compositionend", onCompEnd);
    document.addEventListener("selectionchange", later);
    window.addEventListener("resize", later);
    const ro = new ResizeObserver(later);
    ro.observe(el);
    // Fonts loading late change text widths.
    document.fonts?.ready.then(later);
    later();

    return () => {
      cancelAnimationFrame(frame);
      fieldEvents.forEach((t) => el.removeEventListener(t, later));
      el.removeEventListener("compositionstart", onCompStart);
      el.removeEventListener("compositionend", onCompEnd);
      document.removeEventListener("selectionchange", later);
      window.removeEventListener("resize", later);
      ro.disconnect();
      mirror.remove();
      el.classList.remove("smooth-caret-host");
    };
  }, [target]);

  // The parent re-renders when the field's value changes in code (cleared, reset): re-measure.
  useLayoutEffect(() => schedule.current());

  return <span ref={caret} className="smooth-caret" aria-hidden="true" />;
}
