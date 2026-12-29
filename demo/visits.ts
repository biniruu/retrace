// Scripted visits to the sample site. The browser tests make them quickly, to
// check that every page and signal is reached. `pnpm demo:record` makes them at
// the speed of a person, and keeps what the real tracker sent for the demo.
import type { Locator, Page } from "@playwright/test";

export const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  tablet: { width: 820, height: 1100 },
  mobile: { width: 390, height: 780 },
};
export type Device = keyof typeof VIEWPORTS;

export type Visit = {
  name: string;
  device: Device;
  start: string;
  /** Where the visitor came from. */
  referrer?: string;
  steps(person: Person): Promise<void>;
  /** The pages seen, in order, and what else must be stored. */
  paths: string[];
  signals?: ("rage" | "dead" | "quick_back")[];
  events?: string[];
};

type Options = {
  /** 1 is the speed of a person, and 0 does not wait at all. */
  pace: number;
  origin: string;
  /** Called before the page is left, to wait until what was done on it is stored. */
  beforeLeaving(clicks: number): Promise<void>;
  /** Called on each next page, to wait until it is followed. */
  afterArriving(path: string): Promise<void>;
};

/** Someone who reads, scrolls, points and types. */
export class Person {
  clicks = 0;
  private at = { x: 640, y: 300 };
  private readonly page: Page;
  private readonly isTouch: boolean;
  private readonly options: Options;

  constructor(page: Page, device: Device, options: Options) {
    this.page = page;
    this.isTouch = device !== "desktop";
    this.options = options;
  }

  private button = (name: string) => this.page.getByRole("button", { name, exact: true });
  private wait = (ms: number) => this.page.waitForTimeout(ms * this.options.pace);

  /** Move the mouse as a hand does: along a curve, and slower at the end. */
  private async pointAt(target: Locator) {
    const box = (await target.boundingBox())!;
    const to = { x: box.x + box.width * 0.55, y: box.y + box.height * 0.45 };
    const from = this.at;
    for (let step = 1; step <= 8; step++) {
      const part = 1 - (1 - step / 8) ** 2;
      const bend = Math.sin(part * Math.PI) * 25;
      await this.page.mouse.move(from.x + (to.x - from.x) * part, from.y + (to.y - from.y) * part + bend);
      await this.wait(110);
    }
    this.at = to;
  }

  private async press(target: Locator) {
    await target.scrollIntoViewIfNeeded();
    if (this.isTouch) await target.tap();
    else {
      await this.pointAt(target);
      await this.page.mouse.click(this.at.x, this.at.y);
    }
  }

  /** Answer the notice, which otherwise covers the end of the page. The tracker does not count this click. */
  async accept() {
    await this.wait(1200);
    await this.press(this.button("Accept"));
    await this.wait(600);
  }

  async read(seconds: number) {
    await this.wait(seconds * 1000);
  }

  async scroll(px: number) {
    for (let done = 0; done < Math.abs(px); done += 90) {
      await this.page.mouse.wheel(0, Math.sign(px) * 90);
      await this.wait(140);
    }
    await this.wait(700);
  }

  async click(name: string) {
    await this.press(this.button(name));
    this.clicks++;
    await this.wait(900);
  }

  /** Press the same button again and again, then wait for something to happen. */
  async insist(name: string) {
    await this.press(this.button(name));
    const target = this.button(name);
    for (let i = 0; i < 4; i++) {
      await this.page.waitForTimeout(150);
      await (this.isTouch ? target.tap() : this.page.mouse.click(this.at.x, this.at.y));
    }
    this.clicks += 5;
    // Longer than a click may go unanswered before it counts as dead.
    await this.page.waitForTimeout(1300);
  }

  async type(label: string, text: string) {
    const field = this.page.getByLabel(label, { exact: true });
    await this.press(field);
    this.clicks++;
    await field.pressSequentially(text, { delay: 90 * this.options.pace });
    await this.wait(500);
  }

  async choose(label: string) {
    await this.press(this.page.getByText(label, { exact: true }));
    // The browser makes a second click, on the input of the label.
    this.clicks += 2;
    await this.wait(600);
  }

  /** Follow a link to another page. */
  async follow(link: string, path: string) {
    const target = this.page.getByRole("link", { name: link, exact: true }).first();
    await target.scrollIntoViewIfNeeded();
    await this.options.beforeLeaving(this.clicks);
    await this.press(target);
    this.clicks++;
    await this.page.waitForURL(`${this.options.origin}${path}`);
    await this.options.afterArriving(path);
    await this.wait(900);
  }

  async back(path: string) {
    await this.options.beforeLeaving(this.clicks);
    await this.page.goBack();
    await this.page.waitForURL(`${this.options.origin}${path}`);
    await this.options.afterArriving(path);
    await this.wait(900);
  }
}

const EMAIL = "sam@example.test";

export const VISITS: Visit[] = [
  {
    name: "desktop-buys-and-signs-up", device: "desktop", start: "/", referrer: "https://www.google.com/",
    paths: ["/", "/guides", "/guides/watering", "/kits", "/kits/starter", "/signup"], events: ["signup"],
    async steps(person) {
      await person.accept();
      await person.read(3);
      await person.scroll(270);
      await person.follow("Guides", "/guides");
      await person.read(2);
      await person.follow("How often to water a fern", "/guides/watering");
      await person.read(3);
      await person.scroll(540);
      await person.read(3);
      await person.follow("our kits", "/kits");
      await person.read(2);
      await person.follow("See the starter kit", "/kits/starter");
      await person.read(3);
      await person.click("Add to basket");
      await person.scroll(270);
      await person.follow("Get one tip a month", "/signup");
      await person.type("Email", EMAIL);
      await person.choose("A few plants");
      await person.click("Sign up");
      await person.read(2);
    },
  },
  {
    name: "desktop-signs-up", device: "desktop", start: "/?utm_source=garden-weekly&utm_medium=email&utm_campaign=spring",
    paths: ["/", "/signup"], events: ["signup"],
    async steps(person) {
      await person.accept();
      await person.read(3);
      await person.follow("Newsletter", "/signup");
      await person.read(1);
      await person.type("Email", EMAIL);
      await person.choose("A jungle");
      await person.click("Sign up");
      await person.read(1);
    },
  },
  {
    name: "desktop-broken-button", device: "desktop", start: "/kits", referrer: "https://www.google.com/",
    paths: ["/kits", "/"], signals: ["rage", "dead"],
    async steps(person) {
      await person.accept();
      await person.read(3);
      await person.insist("Tell me when it is back");
      await person.read(2);
      await person.follow("Home", "/");
      await person.read(3);
    },
  },
  {
    name: "desktop-wrong-guide", device: "desktop", start: "/guides", referrer: "https://duckduckgo.com/",
    paths: ["/guides", "/guides/light", "/guides", "/guides/repotting", "/kits/starter"], signals: ["quick_back"],
    async steps(person) {
      await person.accept();
      await person.read(2);
      await person.follow("Which fern suits your room?", "/guides/light");
      await person.read(1);
      await person.back("/guides");
      await person.read(1);
      await person.follow("Repotting without breaking the fronds", "/guides/repotting");
      await person.read(3);
      await person.scroll(450);
      await person.follow("starter kit", "/kits/starter");
      await person.read(3);
      await person.click("Add to basket");
    },
  },
  {
    name: "desktop-leaves-the-form", device: "desktop", start: "/", referrer: "https://www.bing.com/",
    paths: ["/", "/kits", "/kits/starter", "/signup"],
    async steps(person) {
      await person.accept();
      await person.read(2);
      await person.follow("Kits", "/kits");
      await person.read(2);
      await person.follow("See the starter kit", "/kits/starter");
      await person.scroll(360);
      await person.follow("Get one tip a month", "/signup");
      await person.read(2);
      await person.type("Email", "sam@");
      await person.read(3);
    },
  },
  {
    name: "desktop-asks-a-question", device: "desktop", start: "/about",
    paths: ["/about", "/"],
    async steps(person) {
      await person.accept();
      await person.read(3);
      await person.follow("Home", "/");
      await person.read(2);
      await person.click("Show a tip");
      await person.type("Name", "Sam");
      await person.type("Question", "Do ferns like coffee?");
      await person.click("Send");
      await person.read(2);
    },
  },
  {
    name: "desktop-one-look", device: "desktop", start: "/guides/light", referrer: "https://www.google.com/",
    paths: ["/guides/light"],
    async steps(person) { await person.read(5); },
  },
  {
    name: "tablet-reads-then-buys", device: "tablet", start: "/guides", referrer: "https://www.pinterest.com/",
    paths: ["/guides", "/guides/repotting", "/kits/starter"],
    async steps(person) {
      await person.accept();
      await person.read(2);
      await person.follow("Repotting without breaking the fronds", "/guides/repotting");
      await person.read(3);
      await person.scroll(360);
      await person.follow("starter kit", "/kits/starter");
      await person.read(2);
      await person.click("Add to basket");
      await person.read(2);
    },
  },
  {
    name: "tablet-looks-around", device: "tablet", start: "/",
    paths: ["/", "/kits", "/about"],
    async steps(person) {
      await person.accept();
      await person.read(2);
      await person.click("Show a tip");
      await person.follow("Kits", "/kits");
      await person.read(3);
      await person.follow("About", "/about");
      await person.read(3);
    },
  },
  {
    name: "mobile-reads-a-guide", device: "mobile", start: "/guides/watering", referrer: "https://www.google.com/",
    paths: ["/guides/watering", "/kits"],
    async steps(person) {
      await person.accept();
      await person.read(3);
      await person.scroll(450);
      await person.read(2);
      await person.scroll(450);
      await person.follow("our kits", "/kits");
      await person.read(3);
    },
  },
  {
    name: "mobile-one-look", device: "mobile", start: "/", referrer: "https://www.instagram.com/",
    paths: ["/"],
    async steps(person) {
      await person.read(2);
      await person.scroll(540);
      await person.read(2);
    },
  },
  {
    name: "mobile-buys-and-signs-up", device: "mobile", start: "/kits/starter?utm_source=instagram&utm_medium=social&utm_campaign=starter-kit",
    paths: ["/kits/starter", "/signup"], events: ["signup"],
    async steps(person) {
      await person.accept();
      await person.read(3);
      await person.click("Add to basket");
      await person.scroll(270);
      await person.follow("Get one tip a month", "/signup");
      await person.type("Email", EMAIL);
      await person.click("Sign up");
      await person.read(2);
    },
  },
  {
    name: "mobile-broken-button", device: "mobile", start: "/kits",
    paths: ["/kits"], signals: ["rage", "dead"],
    async steps(person) {
      await person.accept();
      await person.read(2);
      await person.insist("Tell me when it is back");
      await person.scroll(180);
      await person.read(1);
    },
  },
  {
    name: "mobile-wrong-guide", device: "mobile", start: "/guides", referrer: "https://www.google.com/",
    paths: ["/guides", "/guides/light", "/guides", "/guides/watering"], signals: ["quick_back"],
    async steps(person) {
      await person.accept();
      await person.read(2);
      await person.follow("Which fern suits your room?", "/guides/light");
      await person.read(1);
      await person.back("/guides");
      await person.follow("How often to water a fern", "/guides/watering");
      await person.scroll(630);
      await person.read(2);
    },
  },
];
