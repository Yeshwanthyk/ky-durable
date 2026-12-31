import { describe, expect, it } from "vitest";
import type { BriefView } from "../../src/protocol";
import { bandOf, lengthOf, mailRead, nextDays, settledClash, timedItems } from "../../src/ui/desk/day";

const ZONE = "America/Los_Angeles";

const at = (clock: string, day = "2026-12-03") => `${day}T${clock}:00-08:00`;

const NOW = Date.parse(at("13:20"));

const DAY = [
  { title: "Standup", at: at("09:00"), end: at("09:15") },
  { title: "Design review", at: at("15:00"), end: at("16:00") },
  { title: "Dentist", at: at("15:00"), end: at("15:45") },
  { title: "Drive to the dentist", at: at("14:35"), end: at("15:00"), type: "drive" as const, usual: 14 },
  { title: "Parcel", at: at("16:00"), end: at("18:00"), type: "window" as const },
  { title: "Flight", at: at("07:10", "2026-12-04") },
  { title: "Electric bill", meta: "Fri" }
];

describe("the picture of the day", () => {
  it("draws what is left of today, the clash in it and the free time around it", () => {
    const band = bandOf(DAY, NOW, ZONE);

    expect(band?.timed.map(({ title, lane }) => [title, lane])).toEqual([["Drive to the dentist", 0], ["Dentist", 0], ["Design review", 1], ["Parcel", 0]]);
    expect(band?.clash).toMatchObject({ first: { title: "Dentist" }, second: { title: "Design review" }, from: Date.parse(at("15:00")), to: Date.parse(at("15:45")) });
    // The parcel's window leaves the user free.
    expect(band?.free.map(({ from, to }) => lengthOf(to - from))).toEqual(["1h 15", "3h"]);
    expect([band?.from, band?.to]).toEqual([Date.parse(at("13:00")), Date.parse(at("19:00"))]);
  });

  it("is none once the last thing is over, and never shows one from another day", () => {
    expect(bandOf(DAY, Date.parse(at("20:00")), ZONE)).toBeNull();
    expect(nextDays(DAY, NOW, ZONE).map(({ title }) => title)).toEqual(["Flight", "Electric bill"]);
    // Read the next morning, yesterday's front page has today's flight in the picture.
    expect(bandOf(DAY, Date.parse(at("06:00", "2026-12-04")), ZONE)?.timed.map(({ title }) => title)).toEqual(["Flight"]);
  });

  it("calls nothing a clash that only touches, or is a drive or a window", () => {
    const touching = [{ title: "A", at: at("14:00"), end: at("15:00") }, { title: "B", at: at("15:00"), end: at("16:00") }, { title: "Drive", type: "drive" as const, at: at("14:30"), end: at("15:00") }];

    expect(bandOf(touching, NOW, ZONE)?.clash).toBeNull();
  });

  it("draws an event without an end as half an hour, and drops one whose time is no time", () => {
    expect(timedItems([{ title: "Call", at: at("14:00") }, { title: "Soon", at: "soon" }])).toMatchObject([{ title: "Call", open: true, to: Date.parse(at("14:30")) }]);
  });

  it("knows a clash the user answered, not one only set aside", () => {
    const clash = bandOf(DAY, NOW, ZONE)?.clash;

    const brief = (answer: string | null): BriefView => ({
      id: "b",
      ref: "brief:clash",
      session: null,
      kind: "decision",
      tone: "risk",
      label: "Clash",
      title: "Two at once",
      subtitle: "",
      body: "",
      cta: "",
      facts: [],
      options: [],
      items: [{ title: "Dentist" }, { title: "design review" }],
      at: 0,
      status: "done",
      answer,
      verdict: null,
      reason: null
    });

    if (!clash) throw new Error("no clash");
    expect(settledClash(clash, [brief("Fri 10:00")])?.answer).toBe("Fri 10:00");
    expect(settledClash(clash, [brief(null)])).toBeUndefined();
  });

  it("counts the mail only where the look counted it", () => {
    expect(mailRead([{ label: "Calendar", value: "7" }, { label: "Mail", value: "41", read: 41, kept: 3 }])).toEqual({ read: 41, kept: 3 });
    expect(mailRead([{ label: "Mail", value: "searched" }])).toBeNull();
  });
});
