# Add Retrace to a site

This gets a page recording on your own computer first. The last section lists what changes for a real site.

## 1. Add the site

Start Retrace with `pnpm dev`. Then, in a second terminal, add the site. `--origin` is the address in the browser's address bar, up to the first single slash:

```bash
pnpm site add --key my-page --name "My page" --origin http://localhost:8080 --timezone Europe/London --consent split
```

The "Sites" page of the dashboard does the same with a form, and shows the script tag of step 2 to copy.

Visits are grouped by day in this time zone. `pnpm site` on its own lists every option.

**Choose the consent mode with care.** It decides what happens before a visitor answers the banner:

| Mode | Before an answer | After "Decline" |
|---|---|---|
| `split` | Pages are counted, with nothing stored on the visitor's device | The same |
| `consent` | Nothing | Nothing |
| `record` | Everything is recorded | Nothing, and the visit so far is deleted |

Do not use `record` on a site with visitors in the EU or the UK. Rules there generally expect consent first. This is a design note, not legal advice.

## 2. Add the script

Put this in the `<head>` of every page. `data-site` is the key from step 1:

```html
<script async src="http://localhost:3002/r.js" data-site="my-page"></script>
```

If the site sends a `Content-Security-Policy` header, allow the script's address in `script-src` and `connect-src`. For example:

```
default-src 'self'; script-src 'self' http://localhost:3002; connect-src 'self' http://localhost:3002
```

## 3. Hide what is personal

What visitors type is always masked, and so is the choice in a list. **Everything else that a page shows is recorded**, such as the name of someone who is signed in. Mark those parts:

```html
<p class="rr-mask">Signed in as Anna Smith</p>
<div class="rr-block">Order 1234, for Anna Smith</div>
```

| Class | In the replay |
|---|---|
| `rr-mask` | The text, as asterisks |
| `rr-block` | An empty box of the same size |

`--mask` and `--block` do the same by CSS selector, without changing the page. Leave the script out of pages that are mostly personal, such as an account page.

These are stored as they are, so keep personal data out of them:

- **Paths**, such as `/users/anna-smith`. Query strings are removed, except `utm_*` and what `--param` allows.
- **`id` attributes**, which are used to say what was clicked.
- **Events**, as described in the next step.

## 4. Optional: events and a consent link

```js
retrace.track("signup", { plan: "free" });
document.querySelector("#privacy-choices").addEventListener("click", () => retrace.consent.open());
```

- `track` counts something that happened. The name can be 64 characters, with up to 10 properties: text, numbers, or true and false. **Never put personal data in them**, such as a name, an email address or a customer number: events are kept for 12 months and are not masked.
- `consent.open` shows the banner again. Visitors need a way to change their mind, so link to it from every page.
- `retrace` exists once the script has loaded. Call it from a click or another event, or write `window.retrace?.track(…)`.

## 5. Check that it works

1. Open your page and press "Accept" on the banner.
2. Click around, and wait 10 seconds or close the tab.
3. Open <http://localhost:3000>. The visit is in the list, and "Watch" plays it.

If it is not there:

- **No banner:** the key or the script's address is wrong, or the page is in a frame. A browser with Global Privacy Control turned on is never recorded and sees no banner.
- **A banner, but no visit:** the browser's Network panel shows why `/v1/events` was refused. 403 means that `--origin` does not match the page's address.
- **A visit without a replay:** look for a Content Security Policy error in the console, or a `--mask` or `--block` selector that is not valid. In that case nothing is recorded, on purpose.
- **A changed setting has no effect:** browsers keep a site's settings for 5 minutes.

## For a real site

- Load the settings with `set -a; . ./.env.deploy; set +a`, and add `--deployed` to the `pnpm site` command.
- Use the site's real address, and the deployed ingest address in place of `http://localhost:3002`.
- Update the site's privacy policy, and link to it from the banner with `--banner`. It should say that a deleted visit can still be restored for 7 days.
