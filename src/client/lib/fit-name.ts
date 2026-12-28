import { cutName } from "@shared/name-end";

/**
 * What of a name fits in `box` on `lines` lines (`cutName`), measured with a hidden line of its own in it, in the same
 * type. Null when all of it fits, or nothing of it can be cut well.
 */
export function fitName(box: HTMLElement, name: string, lines: number, file?: boolean): string | null {
  const ruler = document.createElement("span");
  ruler.style.cssText = "position:absolute;inset:0 0 auto;visibility:hidden;overflow-wrap:anywhere";
  ruler.textContent = "x";
  box.append(ruler);
  const most = ruler.offsetHeight * lines + 1;
  const fits = (text: string) => {
    ruler.textContent = text;
    return ruler.offsetHeight <= most;
  };
  const cut = fits(name) ? null : cutName(name, fits, file);
  ruler.remove();
  return cut;
}
