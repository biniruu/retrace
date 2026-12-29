import "@rrweb/replay/dist/style.css";
import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import type { Heatmap } from "../../lib/heatmap-types";
import { type Background, openBackground } from "./background";
import { findAll } from "./draw";

/** Open the snapshot in `root`. `round` changes whenever its layout does. */
export function useBackground(snapshot: Heatmap["snapshot"]) {
  const root = useRef<HTMLDivElement>(null);
  const [background, setBackground] = useState<Background>();
  const [problem, setProblem] = useState<string>();
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!snapshot) return;
    const abort = new AbortController();
    let opened: Background | undefined;
    openBackground(root.current!, snapshot, abort.signal).then((next) => {
      opened = next;
      next.onLayout(() => setRound((count) => count + 1));
      setBackground(next);
    }, (e: Error) => {
      if (!abort.signal.aborted) setProblem(e.message);
    });
    return () => {
      abort.abort();
      opened?.destroy();
      setBackground(undefined);
      setProblem(undefined);
    };
  }, [snapshot]);
  return { root, background, problem, round };
}

type OverlayProps = {
  root: React.RefObject<HTMLDivElement | null>;
  background: Background;
  label: string;
  /** Changes when the layout of the page does. */
  round: number;
  draw(canvas: HTMLCanvasElement, width: number, height: number, scale: number, top: number): void;
  /** Outlined, and brought into view. */
  selected?: string;
  /** Called with what was clicked in the page. */
  onPick?(element: Element | null): void;
};

/**
 * Lies over the page and scrolls it. The frame keeps the size of the visitor's
 * window, because pages are laid out by it, and scrolls inside.
 */
export function Overlay({ root, background, label, round, draw, selected, onPick }: OverlayProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ scale: 0, pageHeight: 0 });
  const [box, setBox] = useState<DOMRect>();

  useEffect(() => {
    const measure = () => {
      const { width, height, pageHeight } = background;
      const scale = Math.min(1, root.current!.clientWidth / width, Math.max(300, innerHeight - 120) / height);
      background.scale(scale);
      root.current!.style.height = `${height * scale}px`;
      setSize({ scale, pageHeight });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [root, background, round]);

  const show = useCallback(() => {
    if (size.scale === 0) return;
    background.scrollTo(scroller.current!.scrollTop / size.scale);
    const top = background.document.defaultView!.scrollY;
    draw(canvas.current!, background.width * size.scale, background.height * size.scale, size.scale, top);
    setBox(selected ? findAll(background.document, selected)?.[0]?.getBoundingClientRect() : undefined);
  }, [background, draw, size, selected]);
  useEffect(show, [show]);

  // Choosing an element elsewhere brings it into view.
  useEffect(() => {
    if (!selected || size.scale === 0) return;
    const rect = findAll(background.document, selected)?.[0]?.getBoundingClientRect();
    if (rect && (rect.top < 0 || rect.bottom > background.height)) {
      scroller.current!.scrollTop = (rect.top + background.document.defaultView!.scrollY - background.height / 3) * size.scale;
    }
  }, [background, selected, size]);

  function choose(event: MouseEvent) {
    const { left, top } = canvas.current!.getBoundingClientRect();
    onPick?.(background.document.elementFromPoint((event.clientX - left) / size.scale, (event.clientY - top) / size.scale));
  }

  const { scale, pageHeight } = size;
  return (
    <div
      ref={scroller} className="heat-overlay" tabIndex={0} role="region" aria-label={label} onScroll={show}
      style={{ width: background.width * scale, height: background.height * scale, marginTop: -background.height * scale }}
    >
      <div style={{ height: Math.max(pageHeight, background.height) * scale }}>
        <div className="heat-window" style={{ height: background.height * scale }} onClick={choose}>
          <canvas ref={canvas} />
          {box && <span className="heat-selected" style={{ left: box.left * scale, top: box.top * scale, width: box.width * scale, height: box.height * scale }} />}
        </div>
      </div>
    </div>
  );
}
