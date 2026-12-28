import type { Banner } from "@retrace/shared";

export const BANNER_TAG = "retrace-banner";

/** Black or white, whichever stands out more on a color given as #rrggbb. */
export function textOn(color: string): "#000" | "#fff" {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const part = parseInt(color.slice(i, i + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  // Where the contrast with both is the same: (L + 0.05)² = 0.05 × 1.05.
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#000" : "#fff";
}

// Sizes are in pixels, because the page decides what a rem is. Inside a shadow
// root, `!important` on the host wins over the page's own `!important`.
const styles = ({ position, color }: Banner) => `
  :host {
    all: initial !important; display: block !important; position: fixed !important;
    width: 0 !important; height: 0 !important; z-index: 2147483647 !important;
  }
  .box {
    position: fixed; bottom: 0; box-sizing: border-box; display: flex; flex-wrap: wrap; align-items: center;
    gap: 12px 24px; padding: 16px 20px; max-height: 100vh; overflow: auto;
    background: #fff; color: #1a1a1a; border: 1px solid #767676; box-shadow: 0 2px 16px #0004;
    font: 16px/1.5 system-ui, sans-serif;
    ${position === "bottom"
      ? "left: 0; right: 0; justify-content: center; border-width: 1px 0 0;"
      : `${position === "bottom-left" ? "left" : "right"}: 16px; bottom: 16px; width: 380px; max-width: calc(100vw - 32px); border-radius: 8px;`}
  }
  p { margin: 0; max-width: 640px; }
  a { color: inherit; }
  .buttons { display: flex; flex-wrap: wrap; gap: 12px; }
  button {
    font: inherit; font-weight: 600; min-width: 112px; min-height: 44px; padding: 8px 20px; cursor: pointer;
    border: 2px solid #1a1a1a; border-radius: 6px; background: ${color}; color: ${textOn(color)};
  }
  :focus-visible { outline: 3px solid #1a1a1a; outline-offset: 3px; }
  @media print { .box { display: none; } }
`;

/** Show the banner, and return a function that removes it. `takeFocus` when the visitor has asked for it. */
export function showBanner(banner: Banner, takeFocus: boolean, choose: (choice: "accept" | "decline") => void): () => void {
  const host = document.createElement(BANNER_TAG);
  // It is not part of the page, so it stays out of recordings.
  host.className = "rr-block";
  const root = host.attachShadow({ mode: "open" });
  // Unlike a <style> element, this works under a strict Content Security Policy.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(styles(banner));
  root.adoptedStyleSheets = [sheet];

  const element = <Tag extends keyof HTMLElementTagNameMap>(tag: Tag, text = "") => {
    const made = document.createElement(tag);
    made.textContent = text;
    return made;
  };
  const box = element("div");
  box.className = "box";
  box.dir = "auto";
  box.tabIndex = -1;
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-labelledby", "text");
  const text = element("p", banner.text);
  text.id = "text";
  if (banner.policyUrl) {
    const link = element("a", banner.policyLabel);
    link.href = banner.policyUrl;
    text.append(" ", link);
  }
  const buttons = element("div");
  buttons.className = "buttons";
  for (const [label, choice] of [[banner.declineLabel, "decline"], [banner.acceptLabel, "accept"]] as const) {
    const button = element("button", label);
    button.type = "button";
    button.addEventListener("click", () => choose(choice));
    buttons.append(button);
  }
  box.append(text, buttons);
  root.append(box);

  const before = document.activeElement;
  // Beside <body>, where it cannot disturb rules such as `body > :last-child`.
  document.documentElement.append(host);
  if (takeFocus) box.focus();
  return () => {
    host.remove();
    if (takeFocus && before instanceof HTMLElement) before.focus();
  };
}
