import { type Depth, GRID_COLUMNS, GRID_ROW_PX, shareReaching } from "@retrace/shared";
import type { ClickGroup, Heatmap } from "../../lib/heatmap-types";

/** Something at a place on the page, in its own pixels. */
export type Spot = { x: number; y: number; weight: number };

/** Every element that a selector matches, or null if it is not a selector. */
export function findAll(page: Document, selector: string): Element[] | null {
  try {
    return [...page.querySelectorAll(selector)];
  } catch {
    return null;
  }
}

/** Where each group of clicks is on this snapshot, and how many clicks had to be placed without their element. */
export function placeClicks(page: Document, size: { width: number }, groups: ClickGroup[], weigh: (group: ClickGroup) => number) {
  const { scrollX, scrollY } = page.defaultView!;
  const boxes = new Map<string, DOMRect | null>();
  const boxOf = (selector: string) => {
    if (!boxes.has(selector)) {
      const box = findAll(page, selector)?.[0]?.getBoundingClientRect();
      boxes.set(selector, box && box.width > 0 && box.height > 0 ? box : null);
    }
    return boxes.get(selector)!;
  };
  let byPosition = 0;
  const spots = groups.flatMap((group): Spot[] => {
    const weight = weigh(group);
    if (weight === 0) return [];
    const box = boxOf(group.selector);
    if (!box) {
      byPosition += weight;
      return [{ x: (group.pageXPct / 100) * size.width, y: group.pageY, weight }];
    }
    return [{ x: box.left + scrollX + (group.relX / 100) * box.width, y: box.top + scrollY + (group.relY / 100) * box.height, weight }];
  });
  return { spots, byPosition };
}

/** The middle of each cell of the movement grid. */
export const placeMoves = ({ cells }: NonNullable<Heatmap["moves"]>, pageWidth: number): Spot[] =>
  cells.map(({ cell, samples }) => ({
    x: (((cell % GRID_COLUMNS) + 0.5) / GRID_COLUMNS) * pageWidth, y: (Math.floor(cell / GRID_COLUMNS) + 0.5) * GRID_ROW_PX, weight: samples,
  }));

/** One hue, from light to dark, for little to much. */
const RAMP = [[253, 190, 150], [244, 114, 48], [196, 60, 16], [122, 26, 6]];
function color(share: number): [number, number, number] {
  const place = Math.min(0.9999, Math.max(0, share)) * (RAMP.length - 1);
  const i = Math.floor(place);
  return RAMP[i].map((from, channel) => from + (RAMP[i + 1][channel] - from) * (place - i)) as [number, number, number];
}
export const LEGEND = `linear-gradient(to right, ${RAMP.map((step) => `rgb(${step})`).join(", ")})`;

type Place = { scale: number; top: number };

function start(canvas: HTMLCanvasElement, width: number, height: number) {
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  return canvas.getContext("2d", { willReadFrequently: true })!;
}

/** Draw spots that run into each other where they are close. */
export function drawSpots(canvas: HTMLCanvasElement, width: number, height: number, spots: Spot[], { scale, top }: Place, radius: number) {
  const context = start(canvas, width, height);
  const most = Math.max(...spots.map(({ weight }) => weight), 1);
  for (const { x, y, weight } of spots) {
    const [left, down] = [x * scale, (y - top) * scale];
    if (down < -radius || down > height + radius) continue;
    // First only how much there is, as opacity. A single click must still be seen.
    const glow = context.createRadialGradient(left, down, 0, left, down, radius);
    glow.addColorStop(0, `rgb(0 0 0 / ${0.25 + 0.75 * (weight / most)})`);
    glow.addColorStop(1, "rgb(0 0 0 / 0)");
    context.fillStyle = glow;
    context.fillRect(left - radius, down - radius, radius * 2, radius * 2);
  }
  // Then that becomes the color.
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = image;
  const colors = Array.from({ length: 256 }, (_, amount) => color(amount / 255));
  for (let i = 0; i < data.length; i += 4) {
    const amount = data[i + 3];
    if (amount === 0) continue;
    [data[i], data[i + 1], data[i + 2]] = colors[amount];
    data[i + 3] = Math.min(220, 60 + amount);
  }
  context.putImageData(image, 0, 0);
}

/** Outline and color a number of elements. */
export function drawBoxes(canvas: HTMLCanvasElement, width: number, height: number, elements: Element[], { scale }: Place) {
  const context = start(canvas, width, height);
  context.fillStyle = "rgb(244 114 48 / 0.35)";
  context.strokeStyle = "rgb(196 60 16)";
  context.lineWidth = 2;
  for (const element of elements) {
    const box = element.getBoundingClientRect();
    const place = [box.left * scale, box.top * scale, box.width * scale, box.height * scale] as const;
    context.fillRect(...place);
    context.strokeRect(...place);
  }
}

const BAND_PCT = 2;

/** Color the page by how many page views got to each depth. */
export function drawDepths(canvas: HTMLCanvasElement, width: number, height: number, depths: Depth[], firstScreenPct: number | null, pageHeight: number, { scale, top }: Place) {
  const context = start(canvas, width, height);
  const at = (pct: number) => ((pct / 100) * pageHeight - top) * scale;
  for (let pct = 0; pct < 100; pct += BAND_PCT) {
    context.fillStyle = `rgb(${color(shareReaching(depths, pct + BAND_PCT)).join(" ")} / 0.5)`;
    // Whole pixels, so that no line shows where two bands meet.
    const from = Math.round(at(pct));
    context.fillRect(0, from, width, Math.round(at(pct + BAND_PCT)) - from);
  }
  const label = (text: string, y: number, isLeft: boolean) => {
    context.font = "600 13px system-ui, sans-serif";
    const { width: length } = context.measureText(text);
    const x = isLeft ? 8 : width - length - 24;
    context.fillStyle = "#fff";
    context.fillRect(x, y - 11, length + 16, 22);
    context.fillStyle = "#1c2126";
    context.textBaseline = "middle";
    context.fillText(text, x + 8, y + 1);
  };
  for (let pct = 10; pct <= 100; pct += 10) {
    label(`${Math.round(shareReaching(depths, pct) * 100)}% reached ${pct}%`, Math.min(at(pct), pct === 100 ? at(100) - 12 : Infinity), false);
  }
  if (firstScreenPct !== null) {
    const y = at(firstScreenPct);
    context.setLineDash([6, 4]);
    context.lineWidth = 1.5;
    context.strokeStyle = "#1c2126";
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();
    label(`Average first screen: ${Math.round(firstScreenPct)}%`, y, true);
  }
}
