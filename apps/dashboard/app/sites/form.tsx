"use client";

import { type Banner, type BannerPosition, type ConsentMode, defaultBanner, type SiteSettings } from "@retrace/shared";
import { type FormEvent, type ReactNode, useState } from "react";
import type { Site } from "../../lib/sites";
import { isValidSelector } from "../ui/selector";
import { ApiError, send } from "../ui/use-api";

const MODES: [ConsentMode, string][] = [
  ["split", "Split: count pages before a choice, record after “Accept”"],
  ["consent", "Consent: nothing before “Accept”"],
  ["record", "Record: everything until “Decline”"],
];
const LABELS: Record<string, string> = {
  key: "Key", name: "Name", origins: "Addresses", timezone: "Time zone", consentMode: "Consent mode", banner: "Banner",
  maskSelectors: "Text to mask", blockSelectors: "Elements to leave out", allowedParams: "Query parameters to keep",
};
const BANNER_TEXTS = [
  ["text", "Text", 500], ["acceptLabel", "Accept button", 40], ["declineLabel", "Decline button", 40], ["policyLabel", "Policy link text", 60],
] as const;

const lines = (value: FormDataEntryValue | null) => String(value ?? "").split("\n").map((line) => line.trim()).filter(Boolean);

/** Null for the default banner, so that its text keeps following the consent mode. */
function readBanner(form: FormData, mode: ConsentMode): Banner | null {
  const standard = defaultBanner(mode);
  const text = (name: string) => String(form.get(name) ?? "").trim();
  const banner: Banner = {
    text: text("text") || standard.text,
    acceptLabel: text("acceptLabel") || standard.acceptLabel,
    declineLabel: text("declineLabel") || standard.declineLabel,
    policyLabel: text("policyLabel") || standard.policyLabel,
    policyUrl: text("policyUrl") || null,
    position: text("position") as BannerPosition,
    color: text("color"),
  };
  return JSON.stringify(banner) === JSON.stringify(standard) ? null : banner;
}

const readForm = (form: FormData): SiteSettings => {
  const consentMode = form.get("consentMode") as ConsentMode;
  return {
    name: String(form.get("name")).trim(),
    origins: lines(form.get("origins")),
    timezone: String(form.get("timezone")).trim(),
    consentMode,
    banner: readBanner(form, consentMode),
    maskSelectors: lines(form.get("maskSelectors")),
    blockSelectors: lines(form.get("blockSelectors")),
    allowedParams: lines(form.get("allowedParams")),
  };
};

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{hint && <small>{hint}</small>}{children}</label>;
}

type Props = {
  /** Missing for a new site. */
  site?: Site;
  onSaved(id: string): void;
  onCancel?(): void;
};

export function SiteForm({ site, onSaved, onCancel }: Props) {
  const [mode, setMode] = useState<ConsentMode>(site?.consentMode ?? "split");
  const [status, setStatus] = useState<{ error?: string; done?: string }>({});
  const [isBusy, setBusy] = useState(false);
  const standard = defaultBanner(mode);
  // A text that is the default is left empty, so that it can follow the mode.
  const stored = site?.banner;
  const storedStandard = site && defaultBanner(site.consentMode);
  const listed = (values?: string[]) => values?.join("\n") ?? "";

  async function save(form: FormData, isArchived: boolean) {
    const settings = readForm(form);
    const broken = [...settings.maskSelectors, ...settings.blockSelectors].filter((selector) => !isValidSelector(selector));
    if (broken.length > 0) return setStatus({ error: `Not a valid CSS selector: ${broken.join(", ")}. Nothing would be recorded with it.` });
    setBusy(true);
    try {
      if (site) await send("PUT", `/api/sites/${site.id}`, { settings, isArchived });
      const id = site?.id ?? (await send<{ id: string }>("POST", "/api/sites", { key: String(form.get("key")).trim(), settings })).id;
      setStatus({ done: "Saved. Browsers that are on the site now can keep the old settings for 5 minutes." });
      onSaved(id);
    } catch (e) {
      const fields = e instanceof ApiError ? e.fields.map((name) => LABELS[name] ?? name) : [];
      setStatus({ error: `${(e as Error).message}${fields.length > 0 ? `: ${fields.join(", ")}` : ""}` });
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { submitter } = event.nativeEvent as SubmitEvent;
    const isToggle = submitter?.getAttribute("value") === "archive";
    void save(new FormData(event.currentTarget), Boolean(site?.isArchived) !== isToggle);
  }

  return (
    <form className="form" onSubmit={submit}>
      <Field label="Name"><input name="name" required maxLength={100} defaultValue={site?.name} /></Field>
      {!site && (
        <Field label="Key" hint="Public, and part of the install snippet: a-z, 0-9 and hyphens. It cannot be changed later.">
          <input name="key" required maxLength={64} pattern="[a-z0-9\-]+" />
        </Field>
      )}
      <Field label="Addresses" hint="Where data may come from, such as https://example.com. One on each line, without a path.">
        <textarea name="origins" required rows={2} defaultValue={listed(site?.origins)} />
      </Field>
      <Field label="Time zone" hint="Decides which day a visit belongs to. A change applies to new visits only.">
        <input name="timezone" required list="timezones" defaultValue={site?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone} />
      </Field>
      <datalist id="timezones">{Intl.supportedValuesOf("timeZone").map((zone) => <option key={zone} value={zone} />)}</datalist>

      <Field label="Consent mode">
        <select name="consentMode" value={mode} onChange={(e) => setMode(e.target.value as ConsentMode)}>
          {MODES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </Field>
      <p className={mode === "record" ? "warning" : "hint"}>
        Recording by default generally conflicts with EU and UK rules, which expect consent before non-essential tracking or
        device storage. Use “split” or “consent” for a site with visitors there. This is a design note, not legal advice.
      </p>

      <fieldset>
        <legend>Banner</legend>
        {BANNER_TEXTS.map(([name, label, max]) => (
          <Field key={name} label={label}>
            {name === "text"
              ? <textarea name={name} rows={3} maxLength={max} placeholder={standard[name]} defaultValue={stored && stored[name] !== storedStandard![name] ? stored[name] : ""} />
              : <input name={name} maxLength={max} placeholder={standard[name]} defaultValue={stored && stored[name] !== storedStandard![name] ? stored[name] : ""} />}
          </Field>
        ))}
        <Field label="Privacy policy address"><input name="policyUrl" type="url" placeholder="https://example.com/privacy" defaultValue={stored?.policyUrl ?? ""} /></Field>
        <Field label="Position">
          <select name="position" defaultValue={stored?.position ?? standard.position}>
            <option value="bottom">Along the bottom</option>
            <option value="bottom-left">Bottom left</option>
            <option value="bottom-right">Bottom right</option>
          </select>
        </Field>
        <Field label="Button color"><input name="color" type="color" defaultValue={stored?.color ?? standard.color} /></Field>
      </fieldset>

      <fieldset>
        <legend>Privacy</legend>
        <p className="hint">What visitors type is always masked. These are for other personal details that pages show.</p>
        <Field label="Text to mask" hint="CSS selectors, one on each line. The text becomes asterisks.">
          <textarea name="maskSelectors" rows={2} defaultValue={listed(site?.maskSelectors)} />
        </Field>
        <Field label="Elements to leave out" hint="CSS selectors, one on each line. An empty box takes their place.">
          <textarea name="blockSelectors" rows={2} defaultValue={listed(site?.blockSelectors)} />
        </Field>
        <Field label="Query parameters to keep" hint="Names, one on each line. All others are removed, except utm_*.">
          <textarea name="allowedParams" rows={2} defaultValue={listed(site?.allowedParams)} />
        </Field>
      </fieldset>

      <p className="actions">
        <button type="submit" className="primary" disabled={isBusy}>{site ? "Save" : "Add site"}</button>
        {site && <button type="submit" value="archive" disabled={isBusy}>{site.isArchived ? "Save and restore" : "Save and archive"}</button>}
        {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
      </p>
      {site && <p className="hint">An archived site sends and stores nothing new. What it has stays here.</p>}
      {status.error && <p role="alert">{status.error}</p>}
      <p role="status">{status.done}</p>
    </form>
  );
}
