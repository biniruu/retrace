import assert from "node:assert/strict";
import { test } from "node:test";
import { browserOf, deviceOf, isBot, systemOf } from "../../packages/shared/src/index.ts";

const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)";
const KHTML = "AppleWebKit/537.36 (KHTML, like Gecko)";
const WEBKIT = "AppleWebKit/605.1.15 (KHTML, like Gecko)";

test("real browsers are named, and are not taken for bots", () => {
  const cases: [string, string, string][] = [
    [`${WINDOWS} ${KHTML} Chrome/143.0.0.0 Safari/537.36`, "Chrome", "Windows"],
    [`Mozilla/5.0 (Linux; Android 10; K) ${KHTML} Chrome/143.0.0.0 Mobile Safari/537.36`, "Chrome", "Android"],
    [`${IPHONE} ${WEBKIT} CriOS/143.0.7499.38 Mobile/15E148 Safari/604.1`, "Chrome", "iOS"],
    [`Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${KHTML} Chrome/143.0.0.0 Safari/537.36`, "Chrome", "ChromeOS"],
    [`${WINDOWS} ${KHTML} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`, "Edge", "Windows"],
    [`Mozilla/5.0 (Linux; Android 10; K) ${KHTML} Chrome/143.0.0.0 Mobile Safari/537.36 EdgA/143.0.0.0`, "Edge", "Android"],
    [`${IPHONE} ${WEBKIT} Version/18.0 EdgiOS/143.0.3650.66 Mobile/15E148 Safari/605.1.15`, "Edge", "iOS"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0", "Firefox", "Windows"],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0", "Firefox", "Linux"],
    [`${IPHONE} ${WEBKIT} FxiOS/146.0 Mobile/15E148 Safari/605.1.15`, "Firefox", "iOS"],
    [`${MAC} ${WEBKIT} Version/26.1 Safari/605.1.15`, "Safari", "macOS"],
    [`${IPHONE} ${WEBKIT} Version/26.1 Mobile/15E148 Safari/604.1`, "Safari", "iOS"],
    [`${WINDOWS} ${KHTML} Chrome/143.0.0.0 Safari/537.36 OPR/127.0.0.0`, "Opera", "Windows"],
    [`Mozilla/5.0 (Linux; Android 10; K) ${KHTML} SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`, "Samsung Internet", "Android"],
    [`Mozilla/5.0 (Linux; Android 11; CUBOT X50) ${KHTML} Chrome/143.0.0.0 Mobile Safari/537.36`, "Chrome", "Android"],
    ["Something/1.0", "Other", "Other"],
  ];
  for (const [userAgent, browser, system] of cases) {
    assert.deepEqual([browserOf(userAgent), systemOf(userAgent), isBot(userAgent)], [browser, system, false], userAgent);
  }
});

test("known bots are recognised", () => {
  for (const userAgent of [
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    `${KHTML}; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0.1938.76 Safari/537.36`,
    "Mozilla/5.0 (compatible; Yahoo! Slurp; http://help.yahoo.com/help/us/ysearch/slurp)",
    "Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)",
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)",
    `${MAC} ${KHTML} HeadlessChrome/143.0.0.0 Safari/537.36`,
    `${MAC} ${KHTML} Chrome/143.0.0.0 Safari/537.36 Chrome-Lighthouse`,
    "curl/8.7.1",
    "",
  ]) assert.equal(isBot(userAgent), true, userAgent);
});

test("the device type changes at 768 and 1024 pixels", () => {
  assert.deepEqual([320, 767, 768, 1023, 1024, 2560].map(deviceOf), ["mobile", "mobile", "tablet", "tablet", "desktop", "desktop"]);
});
