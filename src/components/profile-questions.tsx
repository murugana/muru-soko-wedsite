"use client";

/**
 * The profile questions — the ONE list every guest-facing form is built from:
 *  - each member's card on /party (PartyManager → MemberCard),
 *  - the welcome questions after /join (WelcomeSteps: one step per question, then flight + party),
 *  - "Add someone to your party" (AddMember: a "Same as {name}" checkbox per question, ticked = copy the adder's
 *    answer; unticked = that question's form opens below, the same form as on the card).
 *
 * Adding a guest field: give it a column (GuestAnswers), map it in ANSWER_PATCH_KEYS (src/server/party.ts) to a
 * PATCH /api/me/party/:id parameter (partyMemberPatchSchema / profileAnswersShape), then add its question here.
 * The type checks below fail the build until all three exist, so a new field can't be left out of sign-up.
 */
import type { UiCopy } from "@/lib/content";
import type { PartyMemberView } from "@/lib/types";
import type { ProfileAnswerKey } from "@/server/validation";

type PartyCopy = UiCopy["party"];
type WelcomeCopy = UiCopy["welcome"];
const fill = (t: string, vars: Record<string, string>) => t.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);

/** Form values per question (what the editor holds). */
export interface ProfileValues {
  /** "" = not answered, "resort", "none", or "hotel:<name>". */
  stay: string;
  /** Event ids; null = not answered. */
  attending: string[] | null;
  /** Transport getting there (airport → hotel, and between the events). */
  needsTransport: boolean | null;
  /** Transport heading back (hotel → airport). */
  needsReturnTransport: boolean | null;
}
export type ProfileKey = keyof ProfileValues;

// Build-time guard: the questions here must be exactly the answer parameters the API accepts.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const QUESTIONS_MATCH_API: Same<ProfileKey, ProfileAnswerKey> = true;
void QUESTIONS_MATCH_API;

export interface QuestionContext {
  resortName: string;
  hotels: readonly string[];
  /** The events this person can choose from (their invitations). */
  events: readonly { id: string; title: string }[];
  /** A saved hotel that is no longer on the Hotels list (kept as an option). */
  savedHotel?: string | null;
  /** Unique per form (radio group names). */
  idPrefix: string;
}

export interface EditorProps<K extends ProfileKey> {
  value: ProfileValues[K];
  onChange: (v: ProfileValues[K]) => void;
  ctx: QuestionContext;
  copy: PartyCopy;
}

export interface ProfileQuestion<K extends ProfileKey> {
  key: K;
  /** Label on /party and in the add form. */
  label: (c: PartyCopy) => string;
  /** The question as the welcome flow asks it. */
  welcomeTitle: (c: WelcomeCopy) => string;
  fromMember: (m: PartyMemberView) => ProfileValues[K];
  same: (a: ProfileValues[K], b: ProfileValues[K]) => boolean;
  /** One line for "Same as {name}: …". */
  summary: (v: ProfileValues[K], ctx: QuestionContext, c: PartyCopy) => string;
  /** PATCH / POST parameters for this answer. */
  toBody: (v: ProfileValues[K]) => Record<string, unknown>;
  Editor: (p: EditorProps<K>) => React.ReactElement;
}

type YesNoKey = "needsTransport" | "needsReturnTransport";

/** A Yes / No radio question (the two transport questions). */
function yesNoQuestion<K extends YesNoKey>(key: K, label: (c: PartyCopy) => string, welcomeTitle: (c: WelcomeCopy) => string, testId: string): ProfileQuestion<K> {
  return {
    key,
    label,
    welcomeTitle,
    fromMember: (m) => m[key] as ProfileValues[K],
    same: (a, b) => a === b,
    summary: (v, _ctx, c) => (v === null ? c.stayNotAnswered : v ? c.transportYes : c.transportNo),
    toBody: (v) => ({ [key]: v }),
    Editor: ({ value, onChange, ctx, copy }) => (
      <fieldset className="grid gap-2" data-testid={testId}>
        <legend className="mb-1 font-medium">{label(copy)}</legend>
        <div className="flex flex-wrap gap-5">
          <label className="check">
            <input type="radio" name={`${ctx.idPrefix}-${key}`} checked={value === true} onChange={() => onChange(true as ProfileValues[K])} />
            <span>{copy.transportYes}</span>
          </label>
          <label className="check">
            <input type="radio" name={`${ctx.idPrefix}-${key}`} checked={value === false} onChange={() => onChange(false as ProfileValues[K])} />
            <span>{copy.transportNo}</span>
          </label>
        </div>
      </fieldset>
    ),
  };
}

const sameEvents = (a: string[] | null, b: string[] | null) => (a === null || b === null ? a === b : a.length === b.length && a.every((x) => b.includes(x)));

export const PROFILE_QUESTIONS: { [K in ProfileKey]: ProfileQuestion<K> } = {
  stay: {
    key: "stay",
    label: (c) => c.stayLabel,
    welcomeTitle: (c) => c.stayTitle,
    fromMember: (m) => (m.stay === "hotel" ? `hotel:${m.hotelName}` : (m.stay ?? "")),
    same: (a, b) => a === b,
    summary: (v, ctx, c) =>
      v === "" ? c.stayNotAnswered : v === "resort" ? fill(c.stayResort, { resort: ctx.resortName }) : v === "none" ? c.stayNone : v.slice("hotel:".length),
    toBody: (v) => (v.startsWith("hotel:") ? { stay: "hotel", hotelName: v.slice("hotel:".length) } : { stay: v || null }),
    Editor: ({ value, onChange, ctx, copy }) => (
      <label className="field">
        <span>{copy.stayLabel}</span>
        <select className="input" value={value} onChange={(e) => onChange(e.target.value)} data-testid="party-stay">
          <option value="">{copy.stayNotAnswered}</option>
          <option value="resort">{fill(copy.stayResort, { resort: ctx.resortName })}</option>
          {ctx.hotels.map((h) => (
            <option key={h} value={`hotel:${h}`}>
              {h}
            </option>
          ))}
          {ctx.savedHotel && !ctx.hotels.includes(ctx.savedHotel) ? <option value={`hotel:${ctx.savedHotel}`}>{ctx.savedHotel}</option> : null}
          <option value="none">{copy.stayNone}</option>
        </select>
      </label>
    ),
  },
  attending: {
    key: "attending",
    label: (c) => c.eventsLabel,
    welcomeTitle: (c) => c.eventsTitle,
    fromMember: (m) => m.attending,
    same: sameEvents,
    summary: (v, ctx, c) => {
      if (v === null) return c.stayNotAnswered;
      const titles = ctx.events.filter((e) => v.includes(e.id)).map((e) => e.title);
      return titles.length ? titles.join(", ") : c.eventsNoneChosen;
    },
    toBody: (v) => ({ attending: v }),
    Editor: ({ value, onChange, ctx, copy }) => (
      <fieldset className="grid gap-2" data-testid="party-events">
        <legend className="mb-1 font-medium">{copy.eventsLabel}</legend>
        {ctx.events.length === 0 ? <p className="text-sm text-ink-soft italic">{copy.eventsNone}</p> : null}
        {ctx.events.map((ev) => (
          <label key={ev.id} className="check">
            <input
              type="checkbox"
              checked={!!value?.includes(ev.id)}
              onChange={(e) => {
                const now = value ?? [];
                onChange(e.target.checked ? [...now.filter((x) => x !== ev.id), ev.id] : now.filter((x) => x !== ev.id));
              }}
            />
            <span>{ev.title}</span>
          </label>
        ))}
      </fieldset>
    ),
  },
  needsTransport: yesNoQuestion("needsTransport", (c) => c.transportLabel, (c) => c.transportTitle, "party-transport"),
  needsReturnTransport: yesNoQuestion("needsReturnTransport", (c) => c.returnTransportLabel, (c) => c.returnTransportTitle, "party-return-transport"),
};

/** The questions in the order they're asked. */
export const PROFILE_ORDER = Object.keys(PROFILE_QUESTIONS) as ProfileKey[];

/** Generic helpers so callers can loop over the questions without per-key code. */
export function valuesOf(m: PartyMemberView): ProfileValues {
  return Object.fromEntries(PROFILE_ORDER.map((k) => [k, PROFILE_QUESTIONS[k].fromMember(m)])) as unknown as ProfileValues;
}
export function sameValue<K extends ProfileKey>(k: K, a: ProfileValues[K], b: ProfileValues[K]): boolean {
  return PROFILE_QUESTIONS[k].same(a, b);
}
export function bodyFor<K extends ProfileKey>(k: K, v: ProfileValues[K]): Record<string, unknown> {
  return PROFILE_QUESTIONS[k].toBody(v);
}

/** One question's form, by key (keeps the per-key types in one place). */
export function QuestionEditor<K extends ProfileKey>({ k, values, setValue, ctx, copy }: { k: K; values: ProfileValues; setValue: <J extends ProfileKey>(k: J, v: ProfileValues[J]) => void; ctx: QuestionContext; copy: PartyCopy }) {
  const Editor = PROFILE_QUESTIONS[k].Editor as (p: EditorProps<K>) => React.ReactElement;
  return <Editor value={values[k]} onChange={(v) => setValue(k, v)} ctx={ctx} copy={copy} />;
}
