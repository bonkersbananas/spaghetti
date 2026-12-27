import { z } from "zod";
import type { WrappedDocument } from "../../src/shared/wrapped/document.ts";

const line = (most: number) => z.string().trim().min(1).max(most);
const photo = z.strictObject({
  id: line(80),
  x: z.number().min(0).max(100).optional(),
  y: z.number().min(0).max(100).optional(),
  zoom: z.number().min(1).max(4).optional(),
});
const hex = z.string().regex(/^#[0-9a-f]{6}$/);
const count = z.number().int().nonnegative();
const person = z.strictObject({ name: line(12), figure: line(3), what: line(10), line: line(44) });

/**
 * What a story must be to be told: the shape of `WrappedDocument`, no sentence longer than its place on the page, and
 * the few numbers that say the same thing twice agreeing with each other.
 */
export const wrappedSchema: z.ZodType<WrappedDocument> = z
  .strictObject({
    names: z.tuple([line(12), line(12)]),
    cover: z.strictObject({ dates: line(32) }),
    first: z.strictObject({
      when: line(36),
      figure: line(6),
      line: line(56),
      photo: photo.nullable(),
      after: line(18),
      failure: line(72),
      failurePhoto: photo.nullable(),
    }),
    hours: z.strictObject({
      hours: count.min(1).max(999),
      layers: count.min(2).max(31),
      headline: line(40),
      line: line(60),
    }),
    colours: z.strictObject({
      figure: line(2),
      what: line(24),
      layers: z.array(z.strictObject({ name: line(15), hex, prints: count.min(1).max(99) })).length(5),
      line: line(48),
    }),
    top: z.array(z.strictObject({ title: line(36), prints: count.min(1), photo: photo.nullable() })).length(5),
    night: z.strictObject({
      byHour: z.array(count).length(24),
      headline: z.string().regex(/^\d\d:00$/),
      line: line(64),
      lone: z.strictObject({ hour: count.max(23), line: line(46) }),
    }),
    longest: z.strictObject({
      figure: line(12),
      title: line(30),
      line: line(84),
      photo: photo.nullable(),
      rings: z.array(hex).min(1).max(8),
    }),
    days: z.strictObject({
      prints: z.array(count).min(2).max(60),
      total: count,
      first: line(6),
      headline: line(46),
      line: line(50),
      marks: z.array(z.strictObject({ day: count, label: line(6) })).max(3),
    }),
    failures: z.strictObject({
      count: count.min(1).max(99),
      headline: line(8),
      line: line(72),
      quote: line(34),
      quoteLine: line(40),
      quotePhoto: photo.nullable(),
    }),
    streak: z.strictObject({ count: count.min(2).max(150), headline: line(20), line: line(62) }),
    two: z.strictObject({ people: z.tuple([person, person]), together: z.tuple([line(30), line(32)]) }),
    photos: z.strictObject({ figure: line(4), what: line(24), line: line(60), shots: z.array(photo).min(6).max(16) }),
    pasta: z.strictObject({ type: line(12), lines: z.array(line(84)).length(3) }),
    poster: z.strictObject({
      figures: z.array(z.strictObject({ figure: line(4), what: line(18) })).length(3),
      winner: line(32),
      next: line(40),
    }),
  })
  .superRefine((doc, ctx) => {
    const wrong = (message: string) => ctx.addIssue({ code: "custom", message });
    const sum = (numbers: number[]) => numbers.reduce((all, one) => all + one, 0);
    if (sum(doc.days.prints) !== doc.days.total) wrong("The days don't add up to the total.");
    if (sum(doc.night.byHour) !== doc.days.total) wrong("The hours of the day don't add up to the total.");
    const most = Math.max(...doc.night.byHour);
    if (Number(doc.night.headline.slice(0, 2)) !== doc.night.byHour.indexOf(most))
      wrong("The headline isn't the busiest hour.");
    if (doc.hours.layers !== Math.ceil(doc.hours.hours / 24)) wrong("The tower has a layer too many or too few.");
    if (doc.days.marks.some(({ day }) => day >= doc.days.prints.length))
      wrong("A day to name isn't in the row of days.");
    if (doc.top.some(({ prints }, i) => i > 0 && prints > (doc.top[i - 1]?.prints ?? 0)))
      wrong("The top five isn't in order.");
    const shots = doc.photos.shots.map(({ id }) => id);
    if (new Set(shots).size !== shots.length) wrong("A photo is on the table twice.");
  });
