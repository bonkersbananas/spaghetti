import { describe, expect, it } from "vitest";
import { iconWeightsUsed } from "../../scripts/vite-phosphor-weights.ts";

const icons = `export {
  Archive as ShelveIcon,
  Cube as BuildsIcon,
  Plus as PlusIcon,
  Star as WishIcon,
  X as CloseIcon,
} from "@phosphor-icons/react";`;

function weights(...sources: string[]) {
  const files = new Map(sources.map((code, at) => [`src/client/file${at}.tsx`, code]));
  return iconWeightsUsed(icons, files);
}

describe("the weights each icon is asked for", () => {
  it("keeps regular and the weights an icon is drawn with", () => {
    const used = weights(`
      import { ShelveIcon, WishIcon } from "@/components/ui/icons";
      export const A = () => <ShelveIcon size={20} weight="bold" />;
      export const B = ({ wished }) => <WishIcon weight={wished ? "fill" : "regular"} />;
      export const C = () => <ShelveIcon aria-label="a > b" />;
    `);
    expect(used.get("Archive")).toEqual(new Set(["regular", "bold"]));
    expect(used.get("Star")).toEqual(new Set(["regular", "fill"]));
    expect(used.get("Cube")).toEqual(new Set(["regular"]));
  });

  it("gives an icon passed as a value the weights that components draw such icons with", () => {
    const used = weights(
      `export const A = () => <Button icon={PlusIcon}>Add</Button>;`,
      `export const B = ({ icon: IconComponent }) => <IconComponent weight="bold" />;
       export const C = ({ icon: Icon, on }) => <Icon weight={on ? "fill" : "regular"} />;`,
    );
    expect(used.get("Plus")).toEqual(new Set(["regular", "bold", "fill"]));
    expect(used.get("X")).toEqual(new Set(["regular"]));
  });

  it("gives the sections' icons the weights the sidebar and the tab bar draw", () => {
    const files = new Map([
      ["src/client/components/shell/sections.ts", `export const a = { icon: BuildsIcon };`],
      ["src/client/file.tsx", `export const B = ({ icon: Icon }) => <Icon weight="bold" />;`],
    ]);
    expect(iconWeightsUsed(icons, files).get("Cube")).toEqual(new Set(["regular", "fill"]));
  });

  it("keeps every weight where a weight can't be read", () => {
    expect(weights(`<CloseIcon weight={w} />`).get("X")).toBe("all");
    expect(weights(`<CloseIcon weight={a ? "fill" : b ? "bold" : "regular"} />`).get("X")).toBe("all");
    expect(weights(`<CloseIcon {...props} />`).get("X")).toBe("all");
    expect(
      weights(
        `const A = ({ icon }) => <icon weight={w} />; const B = ({ I }) => <I weight={w} />; const C = [PlusIcon];`,
      ).get("Plus"),
    ).toBe("all");
  });
});
