import { OfflineBanner, OfflineCompact } from "@/components/shell/OfflineBanner";
import { ThemeSwitch } from "@/components/shell/ThemeSwitch";
import { Label, Panel, Section } from "./shared";

export function AppearanceSection() {
  return (
    <Section
      id="appearance"
      title="Dark & offline"
      note="Every token has a dark value, so every screen has a night version. Switch here to check a component in both. In the dark, elevation comes from lighter surfaces and a lit top edge rather than shadow."
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Panel className="flex flex-col gap-6">
          <ThemeSwitch />
          <p className="text-small text-ink-faint">
            Light, dark or follow the system, remembered per device. It lives in the account sheet on phones and the
            sidebar's account menu on desktop.
          </p>
        </Panel>
        <Panel className="flex min-w-0 flex-col gap-4">
          <Label>Offline notice</Label>
          <OfflineBanner waiting={0} />
          <OfflineBanner waiting={2} />
          <OfflineBanner waiting={0} seenAt={Date.now() - 2 * 60 * 60 * 1000} />
          <div className="flex flex-wrap items-center gap-4">
            <OfflineCompact className="mr-0 border-r-0 pr-0" />
            <OfflineCompact floating />
          </div>
          <p className="text-small text-ink-faint">
            The one quiet place that says there is no connection, in two forms. The strip sits at the top of the page;
            once the page is scrolled so that the strip itself is out of sight, its compact form (above: a label in a
            detail screen's sticky bar on phones, a floating pill at the page's corner elsewhere) takes over, so dimmed,
            read-only things are never unexplained. Captures wait in the outbox on this device. Over data kept from an
            earlier visit the strip also says how old that is (the last row); saved things are read-only until the
            connection is back.
          </p>
        </Panel>
      </div>
    </Section>
  );
}
