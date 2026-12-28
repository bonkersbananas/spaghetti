import { useState } from "react";
import { OpenInStudio } from "@/components/builds/OpenInStudio";
import { Button, ButtonLink, IconButton } from "@/components/ui/Button";
import { ConfirmDelete } from "@/components/ui/ConfirmDelete";
import * as Icons from "@/components/ui/icons";
import { Kbd } from "@/components/ui/Kbd";
import { ShareLinkButton } from "@/components/ui/ShareLinkButton";
import { toast } from "@/components/ui/Toast";
import { Label, Panel, Section } from "./shared";

function ConfirmDeleteDemo() {
  const [asking, setAsking] = useState(false);
  return (
    <ConfirmDelete asking={asking} onAskingChange={setAsking} onConfirm={() => toast.message("Deleted")} what="idea" />
  );
}

function BackToIdeasDemo() {
  const [asking, setAsking] = useState(false);
  return (
    // Idle it is a row in the build's "More" menu; asking, the question takes the top bar's place.
    <div className="flex items-center gap-3">
      {!asking && (
        <Button variant="quiet" icon={Icons.IdeasIcon} onClick={() => setAsking(true)}>
          Back to Ideas
        </Button>
      )}
      <ConfirmDelete
        asking={asking}
        onAskingChange={setAsking}
        onConfirm={() => toast.message("Back in Ideas")}
        what="build"
        verb="Back to Ideas"
        question="Back to Ideas?"
        detail="Its 2 attempts go with it"
        askOnly
        icon={Icons.IdeasIcon}
      />
    </div>
  );
}

export function ButtonSection() {
  return (
    <Section
      id="buttons"
      title="Buttons"
      note="Primary (tomato) for the one main action on a screen; secondary for the rest; quiet in toolbars and lists. ButtonLink is the same face on a link (a download). Tap targets are 44 px on phones."
    >
      <Panel className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" icon={Icons.PlusIcon} shortcut={["C"]}>
            New idea
          </Button>
          <Button variant="secondary" icon={Icons.CameraIcon}>
            Add photo
          </Button>
          <Button variant="quiet">Cancel</Button>
          <Button variant="danger" icon={Icons.TrashIcon}>
            Delete
          </Button>
          <Button variant="floating" size="lg" icon={Icons.PlusIcon}>
            Floating (phone ActionBar)
          </Button>
          <ButtonLink href="#buttons" variant="secondary" icon={Icons.DownloadIcon}>
            Download the original
          </ButtonLink>
        </div>
        <div className="flex flex-col items-start gap-2">
          <Label>Delete an idea or build: asks first, in place</Label>
          <ConfirmDeleteDemo />
        </div>
        <div className="flex flex-col items-start gap-2">
          <Label>A build that began as an idea goes back to Ideas: says so, and what goes with it</Label>
          <BackToIdeasDemo />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" size="sm">
            Small
          </Button>
          <Button variant="primary">Medium</Button>
          <Button variant="primary" size="lg">
            Large
          </Button>
          <Button variant="primary" loading>
            Saving
          </Button>
          <Button variant="primary" disabled>
            Disabled
          </Button>
        </div>
        <div className="flex flex-col items-start gap-2">
          <Label>`wrap`: long words take a second line in a narrow column, 44 px or more on a phone</Label>
          <div className="w-40">
            <Button variant="quiet" size="sm" icon={Icons.UndoIcon} wrap>
              Back to the usual settings
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <IconButton icon={Icons.CloseIcon} label="Close" />
          <IconButton icon={Icons.CameraIcon} label="Take photo" variant="secondary" />
          <IconButton icon={Icons.CameraIcon} label="Snap this print" variant="soft" size="sm" />
          <IconButton icon={Icons.PlusIcon} label="New idea" variant="primary" size="lg" />
          {/* Over a picture or the 3D view's stage: round, 44 px on phones (play on the viewer). */}
          <span className="sg-stage flex items-center self-stretch rounded-md px-3">
            <IconButton icon={Icons.PlayIcon} label="Build it up again" variant="stage" />
          </span>
          <ShareLinkButton kind="item" id="5eed0000-0000-4000-8000-000000000006" title="Desk tidy-up" what="idea" />
          <span className="text-small text-ink-faint hidden items-center gap-2 md:flex">
            Keyboard hints: <Kbd keys={["G", "I"]} /> <Kbd keys={["/"]} /> <Kbd keys={["Ctrl", "K"]} /> (a chord gets a
            quiet +)
            <span className="group hover:bg-ink/5 inline-flex items-center gap-3 rounded-sm px-2 py-1">
              In a column, the cap comes on hover <Kbd keys={["G", "I"]} tone="quiet" />
            </span>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {/* Computers only: "Open in Bambu Studio" on a card (icon) and beside a page's quiet actions (button). */}
          <OpenInStudio icon file={SAMPLE_FILE} />
          <OpenInStudio size="md" file={SAMPLE_FILE} />
          <span className="text-small text-ink-faint">
            Open in Bambu Studio: an icon among a card's actions, a quiet button on the page. Absent on phones and
            tablets.
          </span>
        </div>
      </Panel>
    </Section>
  );
}

const SAMPLE_FILE = { id: "00000000-0000-4000-8000-000000000000", name: "fusilli-knob.gcode.3mf", stored: true };
