import { useState } from "react";
import dragonPhoto from "@/assets/samples/dragon.svg";
import planterPhoto from "@/assets/samples/planter.svg";
import vasePhoto from "@/assets/samples/vase.svg";
import { Button } from "@/components/ui/Button";
import { Card, PhotoDots } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { ClaudeLine } from "@/components/ui/ClaudeLine";
import { DayLine } from "@/components/ui/DayLine";
import { FoldButton } from "@/components/ui/FoldButton";
import { FootButton } from "@/components/ui/FootButton";
import * as Icons from "@/components/ui/icons";
import { LinkCard } from "@/components/ui/LinkCard";
import { MiniCard } from "@/components/ui/MiniCard";
import { NameSourceLine } from "@/components/ui/NameSourceLine";
import { NoteCardThumb } from "@/components/ui/NoteCardThumb";
import { PrintTile, printTileGrid } from "@/components/ui/PrintTile";
import { Reflow } from "@/components/ui/Reflow";
import { Section as GroupSection } from "@/components/ui/Section";

import { toast } from "@/components/ui/Toast";
import { UploadBadge } from "@/components/ui/UploadBadge";
import { WayIn } from "@/components/ui/WayIn";
import { Label, people, Section } from "./shared";

export function CardSection() {
  return (
    <Section
      id="cards"
      title="Cards"
      note="Photo first: the print is the content, the text supports it. Titles are optional; the note stands in."
    >
      <div className="grid grid-cols-2 items-start gap-3 md:grid-cols-3 md:gap-5 xl:grid-cols-4">
        <Card
          photo={{ src: dragonPhoto, alt: "A red articulated dragon on the print bed" }}
          title="Articulated dragon"
          meta="4 attempts · 2 days ago"
          person={people[0]}
          chips={
            <Chip tone="basil" icon={Icons.CheckIcon} className="bg-basil-soft/95">
              Worked
            </Chip>
          }
          onClick={() => toast.message("Cards open their detail in a later phase")}
        />
        <Card
          photo={{ src: planterPhoto, alt: "A planter on the print bed" }}
          naming={
            <ClaudeLine working className="min-h-6">
              Naming…
            </ClaudeLine>
          }
          meta="Just now"
          person={people[0]}
          aspect="portrait"
        />
        <Card
          note="Hook for the AMS spool holder, the stock one rattles. Check the clearance to the wall first."
          sub="for the kitchen"
          meta="Yesterday"
          person={people[1]}
          aspect="portrait"
        />
        <Card
          photo={{ src: planterPhoto, alt: "A green planter with a small plant" }}
          title="Planter with drainage"
          meta="Printing · attempt 2"
          person={people[1]}
          chips={
            <Chip tone="semolina" icon={Icons.ClockIcon} className="bg-semolina-soft/95">
              Printing
            </Chip>
          }
        />
        <Card
          photo={{ src: vasePhoto, alt: "A gold silk-PLA vase" }}
          note="Spiral vase in silk PLA, maybe 0.6 nozzle"
          meta="Just now"
          person={people[0]}
          aspect="portrait"
          photos={[
            { src: vasePhoto, alt: "A gold silk-PLA vase" },
            { src: planterPhoto, alt: "" },
            { src: dragonPhoto, alt: "" },
          ]}
          chips={<UploadBadge state="uploading" progress={0.64} />}
        />
        <Card
          photo={{ src: planterPhoto, alt: "A planter" }}
          note="Herb planter, one more try"
          meta="Just now"
          person={people[1]}
          chips={<UploadBadge state="waiting" />}
        />
      </div>
      <div className="mt-10">
        <Label>
          Several photos: a card swipes between them (arrows on hover with a mouse), and PhotoDots say which shows. Past
          five the row slides and the edge dots shrink.
        </Label>
        <div className="bg-paper-deep flex flex-wrap items-center gap-4 rounded-lg p-4">
          <PhotoDots count={2} index={0} />
          <PhotoDots count={3} index={1} />
          <PhotoDots count={5} index={4} />
          <PhotoDots count={9} index={0} />
          <PhotoDots count={9} index={4} />
          <PhotoDots count={9} index={8} />
        </div>
      </div>
      <div className="mt-10">
        <Label>Note cards: the shorter the note, the larger it is set (NoteFace, by length)</Label>
        <div className="grid grid-cols-2 items-start gap-3 md:grid-cols-4 md:gap-5">
          <Card note="Hook for the bike helmet" meta="xl · up to 32 letters" aspect="portrait" />
          <Card
            note="Bag clips for the coffee, with a little spoon holder on the side."
            meta="lg · up to 72"
            aspect="portrait"
          />
          <Card
            note="Replacement knob for the oven, 6 mm D-shaft. Measure the old one before it breaks completely."
            meta="md · up to 130"
            aspect="portrait"
          />
          <Card
            note={
              "Drawer bins on a 42 mm grid for the screws, the spare nozzles and the hex keys. Two heights, so the tall drivers stand up.\n\nLabels in a second color, swapped at the layer they start on."
            }
            meta="sm · longer, fades at the end"
            aspect="portrait"
          />
        </div>
      </div>
      <div className="mt-10">
        <Label>
          One name for each idea (shared/item-name.ts): a title someone typed; else an untitled link idea's page title,
          said on its note face over the site; else the note's first words; else a photo with no words is the quiet
          "Untitled idea" (`standIn`), the same on its page, in search and in the palette
        </Label>
        <div className="grid grid-cols-2 items-start gap-3 md:grid-cols-4 md:gap-5">
          <Card
            note="makerworld.com/en/models/1234567-gridfinity-baseplate"
            linkName="Gridfinity baseplate, 4x4"
            meta="Its page's title"
            aspect="portrait"
          />
          <Card
            note="printables.com/model/734512-ams-roller-spool-holder"
            linkName="Roller spool holder for the AMS, with bearings, quick-swap hubs and a drawer for desiccant"
            meta="A long one wraps"
            aspect="portrait"
          />
          <Card note="Hook for the bike helmet" meta="Its note's first words" aspect="portrait" />
          <Card
            photo={{ src: dragonPhoto, alt: "Photo of an idea" }}
            title="Untitled idea"
            standIn
            meta="A photo, no words"
            aspect="portrait"
          />
          <Card
            photo={{ src: vasePhoto, alt: "A gold silk-PLA vase" }}
            title="Retry the cable comb with a brim"
            meta="A photo and a note: its first line, in the title face (decision 0098)"
            aspect="portrait"
          />
          <Card
            photo={{ src: planterPhoto, alt: "A green planter" }}
            title="Gear for the toy"
            meta="A typed title, the same face"
            aspect="portrait"
          />
          <Card
            note="makerworld.com/en/models/1177790"
            linkName="Untitled idea"
            standIn
            meta="A link with no words: quiet, over its site, once"
            aspect="portrait"
          />
        </div>
        <Label>
          On its page the title field stays empty with a link's name as its placeholder (a step smaller on a phone), one
          quiet line says where it came from (NameSourceLine), and the link card leaves out the title the heading
          already says; a name borrowed from the note is not said above it: the field just reads "Add a title"
        </Label>
        <div className="max-w-content flex flex-col gap-3">
          <p className="font-display text-headline text-ink-faint max-md:text-title font-semibold">
            Gridfinity baseplate, 4x4
          </p>
          <NameSourceLine className="-mt-2" />
          <LinkCard
            url="https://makerworld.com/en/models/1234567-gridfinity-baseplate"
            model={{
              kind: "page",
              site: "makerworld",
              name: "MakerWorld",
              url: "https://makerworld.com/en/models/1234567-gridfinity-baseplate",
            }}
            titleShownAbove
          />
        </div>
      </div>
      <div className="mt-10">
        <Label>
          Mini cards, for a row that scrolls sideways with snap (Up next, which stays small: decision 0065): the cover
          only, so a drag never fights a photo swipe, the title under it (a word too long for the line is hyphenated),
          room for a menu button in the corner, and a note-only idea's note filling the face
        </Label>
        <ul className="no-scrollbar relative flex snap-x snap-proximity gap-2.5 overflow-x-auto pb-1">
          {/* Mini cards fade in from a Reflow, as in the app: outside one they would stay at their first frame. */}
          <Reflow>
            <MiniCard
              link={{ to: "/styleguide" }}
              photo={{ src: dragonPhoto, alt: "A red articulated dragon on the print bed" }}
              title="Articulated dragon"
            />
            <MiniCard
              link={{ to: "/styleguide" }}
              photo={{ src: vasePhoto, alt: "A gold silk-PLA vase" }}
              title="Spiral vase in silk PLA, maybe 0.6 nozzle"
            />
            <MiniCard
              link={{ to: "/styleguide" }}
              photo={{ src: planterPhoto, alt: "A green planter" }}
              title="Supercalifragilisticexpialidocious planter"
            />
            <MiniCard
              link={{ to: "/styleguide" }}
              note="Replacement knob for the oven, 6 mm D-shaft. Measure the old one before it breaks completely."
            />
            <MiniCard link={{ to: "/styleguide" }} note="ikea.com/se/en/p/skadis-pegboard-white-20320802" />
            <MiniCard link={{ to: "/styleguide" }} photo={{ src: planterPhoto, alt: "A green planter" }} />
          </Reflow>
        </ul>
        <Label>
          Slim mini cards (`slim`), Up next on a phone: one line, a 48 px cover beside a two-line name, the menu drawn
          small at the right end; a note-only idea's cover is NoteCardThumb, the note card in miniature, and a link-only
          idea's is LinkCard's letter tile (as on wishlist rows)
        </Label>
        <ul className="no-scrollbar relative mb-6 flex snap-x snap-proximity gap-3 overflow-x-auto py-1">
          <Reflow>
            <MiniCard
              slim
              link={{ to: "/styleguide" }}
              photo={{ src: dragonPhoto, alt: "A red articulated dragon on the print bed" }}
              title="Articulated dragon"
            />
            <MiniCard
              slim
              link={{ to: "/styleguide" }}
              photo={{ src: vasePhoto, alt: "A gold silk-PLA vase" }}
              title="Spiral vase in silk PLA, maybe 0.6 nozzle"
            />
            <MiniCard
              slim
              link={{ to: "/styleguide" }}
              note="Replacement knob for the oven, 6 mm D-shaft. Measure the old one before it breaks completely."
            />
            <MiniCard
              slim
              link={{ to: "/styleguide" }}
              note="ikea.com/se/en/p/skadis-pegboard-white-20320802"
              linkName="Skadis pegboard white"
              letter="I"
            />
            <MiniCard slim link={{ to: "/styleguide" }} title="Untitled idea" standIn />
          </Reflow>
        </ul>
        <Label>
          The same thumb straight on the page (`raised`, Deleted's rows and Search's tiles): by day it rises as a card,
          cream on a soft shadow, since the note's paper is the page's own; at night it stays the note's step
        </Label>
        <div className="mb-6 flex items-center gap-4">
          <span className="size-12">
            <NoteCardThumb raised />
          </span>
          <span className="size-12">
            <NoteCardThumb raised letter="M" />
          </span>
          <span className="size-20">
            <NoteCardThumb raised />
          </span>
        </div>
        <Label>
          Mini cards with news, three across on a phone (`fill`): the title and one quiet line for what happened, as in
          "Since Thursday"
        </Label>
        <ul className="relative grid max-w-sm grid-cols-3 gap-3 md:flex md:max-w-none">
          <Reflow>
            <MiniCard
              fill
              link={{ to: "/styleguide" }}
              photo={{ src: dragonPhoto, alt: "A red articulated dragon on the print bed" }}
              title="Articulated dragon"
              sub="worked"
            />
            <MiniCard
              fill
              link={{ to: "/styleguide" }}
              photo={{ src: vasePhoto, alt: "A gold silk-PLA vase" }}
              title="Spiral vase"
              sub="spaghetti, printing again"
            />
            <MiniCard
              fill
              link={{ to: "/styleguide" }}
              note="Hook for the bike helmet"
              title="Helmet hook"
              sub="captured"
            />
          </Reflow>
        </ul>
      </div>
      <div className="mt-10">
        <Label>
          Print tiles, for finished prints (Done on Builds): the picture with its name and date under it, no card. The
          newest are `lead` tiles (4:3, the first on a phone, two from md, three from xl); the rest are squares, two
          across on a phone, three from md, six from xl. A print with only a note shows it as a card, and when that note
          is the title the caption is just the date; a long name takes two lines and ends in …
        </Label>
        <ul className={printTileGrid}>
          <PrintTile
            lead={0}
            link={{ to: "/styleguide" }}
            photo={{ src: dragonPhoto, alt: "A red articulated dragon on the print bed" }}
            title="Articulated dragon"
            meta="3 h ago"
          />
          <PrintTile
            lead={1}
            link={{ to: "/styleguide" }}
            photo={{ src: vasePhoto, alt: "A gold silk-PLA vase" }}
            title="Spiral vase in silk PLA, maybe 0.6 nozzle, with a very long name"
            meta="Yesterday"
          />
          <PrintTile
            lead={2}
            link={{ to: "/styleguide" }}
            photo={{ src: planterPhoto, alt: "A green planter" }}
            title="Planter"
            meta="Nov 12"
          />
          <PrintTile
            link={{ to: "/styleguide" }}
            photo={{ src: planterPhoto, alt: "A green planter" }}
            title="Drawer bins, 42 mm grid"
            meta="Sep 27"
          />
          <PrintTile link={{ to: "/styleguide" }} note="Hook for the bike helmet" meta="Oct 31" />
        </ul>
      </div>
      <div className="mt-10">
        <Label>
          This week's cards by day (Ideas, decision 0102): once this week's full cards span two days or more, a quiet
          `DayLine` ("Today", "Yesterday", "Saturday", by Stockholm's calendar) heads each day's run of cards and spans
          the grid's columns. A label in the small faint face, sentence case so it never reads as a group's overline; no
          rule, nothing sticky
        </Label>
        <div className="flex flex-col gap-6 md:gap-8">
          <div className="flex flex-col gap-2.5 md:gap-3">
            <DayLine as="h3">Today</DayLine>
            <div className="grid grid-cols-2 items-start gap-3 md:grid-cols-4 md:gap-5">
              <Card
                photo={{ src: vasePhoto, alt: "A gold silk-PLA vase" }}
                title="Spiral vase"
                meta="1 h ago"
                person={people[0]}
                aspect="portrait"
              />
              <Card note="Cable clip for the desk leg" meta="3 h ago" person={people[1]} aspect="portrait" />
            </div>
          </div>
          <div className="flex flex-col gap-2.5 md:gap-3">
            <DayLine as="h3">Saturday</DayLine>
            <div className="grid grid-cols-2 items-start gap-3 md:grid-cols-4 md:gap-5">
              <Card
                photo={{ src: dragonPhoto, alt: "A red articulated dragon on the print bed" }}
                title="Articulated dragon"
                meta="2 days ago"
                person={people[0]}
                aspect="portrait"
              />
            </div>
          </div>
        </div>
      </div>
      <div className="mt-10">
        <Label>
          An inbox time group (Ideas, decision 0092): the newest ideas are full cards with no heading; the rest are
          square tiles (`MiniCard fill tile`, name in `tile-name`) under a `Section as="h3" size="overline"` with its
          count, three across on a phone and up to six from md. A note-only tile is the note's own words filling its
          square (`NoteFace compact="fill"`, fading at the end). With a mouse the card's "…" shows on hover or focus; on
          a touch screen there is no dot: a long press lifts the tile and opens the menu. A long group folds behind the
          shared `FoldButton`, which says what it adds
        </Label>
        <div className="max-w-content">
          <GroupSection id="styleguide-group" as="h3" size="overline" title="Last week" count={21}>
            <ul className="relative grid grid-cols-3 gap-2 md:grid-cols-6 md:gap-4">
              <Reflow>
                <MiniCard
                  fill
                  tile
                  className="md:w-full"
                  link={{ to: "/styleguide" }}
                  photo={{ src: dragonPhoto, alt: "A red articulated dragon on the print bed" }}
                  title="Articulated dragon"
                />
                <MiniCard
                  fill
                  tile
                  className="md:w-full"
                  link={{ to: "/styleguide" }}
                  photo={{ src: vasePhoto, alt: "A gold silk-PLA vase" }}
                  title="Spiral vase"
                />
                <MiniCard
                  fill
                  tile
                  className="md:w-full"
                  link={{ to: "/styleguide" }}
                  note="Hook for the bike helmet, the stock one rattles. Check the clearance to the wall first."
                />
                <MiniCard
                  fill
                  tile
                  className="md:w-full"
                  link={{ to: "/styleguide" }}
                  photo={{ src: planterPhoto, alt: "A green planter" }}
                  title="Untitled idea"
                  standIn
                />
                <MiniCard
                  fill
                  tile
                  className="md:w-full"
                  link={{ to: "/styleguide" }}
                  note="Replacement knob for the oven, 6 mm D-shaft"
                  title="Oven knob"
                />
              </Reflow>
            </ul>
            <FoldButton
              count={16}
              from="last week"
              onOpen={() => toast.message("Opens the rest of the group in place")}
            />
            {/* The label form, where "more from …" doesn't fit: Search's groups ("Show all 35"). */}
            <FoldButton label="Show all 35" onOpen={() => toast.message("Opens the rest of the group in place")} />
          </GroupSection>
        </div>
      </div>
      <div className="mt-10">
        <Label>
          Small older months share rows (decision 0098, from md): consecutive groups of at most three tiles sit beside
          each other on the tile grid, each as wide as its tiles and at least two columns, with its own overline and
          count; a larger group keeps a row of its own. Here three, two and one tiles on a six-column grid
        </Label>
        <div className="grid gap-x-4 gap-y-8 md:grid-cols-6">
          {(
            [
              ["September", 3, "md:col-span-3"],
              ["August", 2, "md:col-span-2"],
              ["July 2025", 1, "md:col-span-2"],
            ] as const
          ).map(([month, tiles, span]) => (
            <GroupSection
              key={month}
              id={`styleguide-month-${month}`}
              as="h3"
              size="overline"
              title={month}
              count={tiles}
              className={`min-w-0 ${span}`}
            >
              <ul className={`grid gap-2 md:gap-4 ${tiles === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
                {Array.from({ length: tiles }, (_, n) => (
                  <MiniCard
                    // biome-ignore lint/suspicious/noArrayIndexKey: a fixed demo.
                    key={n}
                    fill
                    tile
                    className="md:w-full"
                    link={{ to: "/styleguide" }}
                    photo={{ src: [dragonPhoto, vasePhoto, planterPhoto][n] ?? planterPhoto, alt: "A print" }}
                    title={["Dragon", "Vase", "Planter"][n]}
                  />
                ))}
              </ul>
            </GroupSection>
          ))}
        </div>
      </div>
      <div className="mt-10">
        <Label>
          A quiet way in near the top of a page (`WayIn`, decision 0098): “Archived 4” under Ideas’ header on a phone,
          where the foot is three screens down. It opens a sheet; drawn only while there is something to open
        </Label>
        <WayIn
          icon={Icons.ArchiveIcon}
          count={4}
          label="Archived ideas, 4"
          onOpen={() => toast.message("Opens a sheet")}
        >
          Archived
        </WayIn>
      </div>
      <div className="mt-10">
        <Label>
          The foot of a list (decision 0094): one quiet `FootButton` for a small side of the page that is not its point,
          “Archived 12” under the inbox. It opens the archived ideas in place, as quiet rows of the same form as
          Started’s, and draws nothing while there are none
        </Label>
        <StyleguideFoot />
      </div>
      <div className="mt-10">
        <Label>
          Upkeep on the Printer page: what is due is a row on a card with how late it is in `semolina-ink` words (“110
          print hours overdue”) and a `secondary` Done; what is not due rests below on the card's text edge as quiet
          rows, “in 40 print hours”, with a `quiet` Done (word and check: a bare tick reads as “fine”), and more than
          three fold under one `FootButton` (“4 more, all fine”)
        </Label>
        <div className="max-w-content flex flex-col gap-1 px-4">
          {[
            ["Replace the air filter", "in 6 weeks"],
            ["Check the belts", "in 2 months"],
            ["Lubricate the rods", "in 155 print hours"],
          ].map(([name, when]) => (
            <div key={name} className="flex min-h-12 items-center gap-3">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-body text-ink-soft truncate">{name}</span>
                <span className="text-small text-ink-faint tabular truncate">{when}</span>
              </span>
              <Button variant="quiet" size="sm" icon={Icons.CheckIcon}>
                Done
              </Button>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-10">
        <Label>
          Link cards, under a note: the page's title and site once known, the address until then (and for good when
          there is none)
        </Label>
        <div className="max-w-content grid grid-cols-1 gap-2">
          <LinkCard url="https://makerworld.com/en/models/drawer-bins" />
          <LinkCard url="https://www.example.com/a/model/without-a-title-yet" />
        </div>
      </div>
    </Section>
  );
}

function StyleguideFoot() {
  const [open, setOpen] = useState(false);
  return (
    <FootButton open={open} onOpen={() => setOpen(!open)}>
      Archived 12
    </FootButton>
  );
}
