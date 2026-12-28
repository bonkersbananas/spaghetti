import { cutName } from "@shared/name-end";
import { keepUnits } from "@shared/typography";

/** A name as it is drawn: a number stays with its unit, and a file's may break after a "_". */
export const drawnName = (name: string, file = false) => keepUnits(file ? name.replace(/_(?=.)/g, "_\u200b") : name);

/**
 * What of a drawn name fits in `box` (positioned) on so many lines, measured in its own type (`cutName`), with `spare`
 * px to go; null when all of it does. Plain DOM: the shared page's script uses it too (src/guest/names.ts).
 */
export function fitName(
  box: HTMLElement,
  name: string,
  lines: number,
  spare: number,
  file?: boolean,
  keep?: string,
): string | null {
  const ruler = document.createElement("span");
  ruler.style.cssText = "position:absolute;inset:0 0 auto;visibility:hidden;white-space:normal;overflow-wrap:anywhere";
  ruler.style.right = `${spare}px`;
  ruler.textContent = "x";
  box.append(ruler);
  const most = ruler.offsetHeight * lines + 1;
  const fits = (text: string) => {
    ruler.textContent = text;
    return ruler.offsetHeight <= most;
  };
  const cut = fits(name) ? null : cutName(name, fits, file, keep);
  ruler.remove();
  return cut;
}
