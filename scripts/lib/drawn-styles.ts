/**
 * What the browser really draws, held against the tokens: for each visible element with text, a control or a painted
 * surface, its computed font, size, colour, contrast, corners, shadow and (on a phone) press target, and whatever is
 * not in the design system. `strays` runs inside the page (page.evaluate), so it uses nothing from this module.
 * scripts/design-measure.ts opens the screens and adds up what this finds.
 */

export interface Stray {
  kind: string;
  /** What was drawn, in the design system's words where it has them ("15px / 22px", "ink/0.04"). */
  value: string;
  /** The React components around it, nearest first (the dev server only). */
  component: string;
  /** The words on it, or its name. */
  text: string;
  classes: string;
}

export interface StrayOptions {
  /** Whether press targets are measured (a phone). */
  phone: boolean;
}

export function strays({ phone }: StrayOptions): Stray[] {
  const found: Stray[] = [];
  type Rgba = [number, number, number, number];

  // --- colours -------------------------------------------------------------------------------------------------------
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  const gamma = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
  const parsed = new Map<string, Rgba | null>();
  /** Any colour getComputedStyle answers with, as sRGB (0 to 255) and alpha. */
  function rgba(value: string): Rgba | null {
    const known = parsed.get(value);
    if (known !== undefined) return known;
    const numbers = (value.match(/-?[\d.]+(?:e-?\d+)?%?/g) ?? []).map((n) =>
      n.endsWith("%") ? Number.parseFloat(n) / 100 : Number.parseFloat(n),
    );
    let out: Rgba | null = null;
    if (value.startsWith("rgb")) out = [numbers[0] ?? 0, numbers[1] ?? 0, numbers[2] ?? 0, numbers[3] ?? 1];
    else if (value.startsWith("color(srgb")) {
      const [r = 0, g = 0, b = 0, a = 1] = numbers;
      out = [r * 255, g * 255, b * 255, a];
    } else if (value.startsWith("oklab")) {
      const [L = 0, A = 0, B = 0, alpha = 1] = numbers;
      const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
      const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
      const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
      out = [
        255 * clamp(gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)),
        255 * clamp(gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)),
        255 * clamp(gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)),
        alpha,
      ];
    }
    parsed.set(value, out);
    return out;
  }
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;width:0;height:0;transition:none;pointer-events:none";
  document.body.append(probe);
  const tokens: Array<{ name: string; color: Rgba }> = [];
  const shadows = new Map<string, string>();
  const names = new Set<string>();
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    const walk = (list: CSSRuleList) => {
      for (const rule of Array.from(list)) {
        const style = (rule as CSSStyleRule).style as CSSStyleDeclaration | undefined;
        if (style) for (const name of Array.from(style)) if (/^--(sg|color|shadow)-/.test(name)) names.add(name);
        const inner = (rule as CSSGroupingRule).cssRules;
        if (inner) walk(inner);
      }
    };
    walk(rules);
  }
  for (const name of names) {
    if (/shadow|ring/.test(name)) {
      probe.style.boxShadow = "none";
      probe.style.boxShadow = `var(${name})`;
      const drawn = getComputedStyle(probe).boxShadow;
      if (drawn !== "none") shadows.set(drawn, name.replace(/^--(sg|color|shadow)-/, ""));
      continue;
    }
    if (!name.startsWith("--sg-")) continue;
    if (!CSS.supports("color", getComputedStyle(document.documentElement).getPropertyValue(name).trim())) continue;
    probe.style.color = `var(${name})`;
    const color = rgba(getComputedStyle(probe).color);
    if (color) tokens.push({ name: name.replace("--sg-", ""), color });
  }
  // Several tokens share a colour (ink, select, qr-ink): the plainest name says it best.
  const plain = [
    "ink",
    "ink-soft",
    "ink-faint",
    "ink-ghost",
    "paper",
    "cream",
    "on-accent",
    "tomato",
    "basil",
    "semolina",
  ];
  const rank = (name: string) => (plain.includes(name) ? plain.indexOf(name) : plain.length);
  tokens.sort((a, b) => rank(a.name) - rank(b.name));
  /** "ink/0.04" for a token at an opacity, or null for a colour no token gives. */
  function tokenFor(value: string): string | null {
    const color = rgba(value);
    if (!color) return null;
    if (color[3] === 0) return "transparent";
    // A colour at a low opacity comes back rounded: the fainter, the further its channels may be off.
    const slack = 1.6 + 1 / Math.max(color[3], 0.02);
    const near = tokens.filter(({ color: t }) =>
      [0, 1, 2].every((i) => Math.abs((t[i] ?? 0) - (color[i] ?? 0)) <= slack),
    );
    if (!near.length) return null;
    const exact = near.find(({ color: t }) => Math.abs(t[3] - color[3]) < 0.006);
    if (exact) return exact.name;
    const solid = near.find(({ color: t }) => t[3] === 1);
    return solid ? `${solid.name}/${Math.round(color[3] * 1000) / 1000}` : null;
  }

  const over = (top: Rgba, under: Rgba): Rgba => {
    const alpha = top[3] + under[3] * (1 - top[3]);
    if (!alpha) return [0, 0, 0, 0];
    const mix = (i: 0 | 1 | 2) => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / alpha;
    return [mix(0), mix(1), mix(2), alpha];
  };
  const luminance = (c: Rgba) => {
    const channel = (v: number) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]);
  };

  // --- what an element is ---------------------------------------------------------------------------------------------
  const styles = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (el: Element) => {
    let style = styles.get(el);
    if (!style) {
      style = getComputedStyle(el);
      styles.set(el, style);
    }
    return style;
  };
  function componentsOf(el: Element): string {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    // biome-ignore lint/suspicious/noExplicitAny: React's own fiber, which has no public type
    let fiber = key ? (el as any)[key] : null;
    const chain: string[] = [];
    while (fiber && chain.length < 3) {
      const type = fiber.type;
      const name =
        typeof type === "function" ? type.displayName || type.name : type?.render?.displayName || type?.render?.name;
      if (
        name &&
        /^[A-Z]/.test(name) &&
        !/^(Primitive|Slot|Presence|Portal|Motion|Link|Match|Outlet|Lazy|Context|Catch|Safe|Dismissable|Focus|Popper|Dialog)/.test(
          name,
        ) &&
        chain[chain.length - 1] !== name
      )
        chain.push(name);
      fiber = fiber.return;
    }
    return chain.join(" < ") || el.closest("[data-sonner-toaster]")?.tagName.replace("OL", "Toaster") || "?";
  }
  const nameOf = (el: Element) =>
    (el.getAttribute("aria-label") ?? (el as HTMLInputElement).placeholder ?? el.textContent ?? "")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 48);
  function report(kind: string, value: string, el: Element, text = nameOf(el)) {
    found.push({
      kind,
      value,
      component: componentsOf(el),
      text,
      classes: `${el.tagName.toLowerCase()}.${(el.getAttribute("class") ?? "").slice(0, 160)}`,
    });
  }

  // --- the measures ---------------------------------------------------------------------------------------------------
  const root = getComputedStyle(document.documentElement);
  const px = (value: string) => (value.endsWith("rem") ? Number.parseFloat(value) * 16 : Number.parseFloat(value));
  const scale = new Map<string, string>();
  for (const name of names) {
    const match = /^--sg-text-(.+)-lh$/.exec(name);
    if (!match) continue;
    const size = px(root.getPropertyValue(`--sg-text-${match[1]}`).trim());
    scale.set(`${size}`, `${px(root.getPropertyValue(name).trim())}`);
  }
  const smallest = Math.min(...Array.from(scale.keys(), Number));
  const radii = new Set(["0px", "6px", "10px", "14px", "20px", "28px", "999px", "50%", "30%"]);

  /** The contrast of `color` on what is behind `el`, or null over a picture or a gradient. */
  function contrastOf(el: Element, color: Rgba): number | null {
    let ink: Rgba = color;
    let ground: Rgba = [0, 0, 0, 0];
    for (let at: Element | null = el; at; at = at.parentElement) {
      const style = styleOf(at);
      if (style.backgroundImage !== "none" && ground[3] < 0.99) return null;
      const fill = rgba(style.backgroundColor) ?? [0, 0, 0, 0];
      ink = over(ink, fill);
      ground = over(ground, fill);
      const opacity = Number(style.opacity);
      ink = [ink[0], ink[1], ink[2], ink[3] * opacity];
      ground = [ground[0], ground[1], ground[2], ground[3] * opacity];
    }
    const page: Rgba = [255, 255, 255, 1];
    const [hi = 0, lo = 0] = [luminance(over(ink, page)), luminance(over(ground, page))].sort((a, b) => b - a);
    return (hi + 0.05) / (lo + 0.05);
  }
  /** What lies between an absolutely placed element and its own ancestors' ground: a photo, another surface. */
  function overPicture(el: Element, box: DOMRect): boolean {
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) {
      // Off screen: a picture in the same positioned box counts.
      let at: Element | null = el;
      while (at && styleOf(at).position !== "absolute") at = at.parentElement;
      return !!at?.parentElement?.querySelector("img, canvas, video");
    }
    for (const at of document.elementsFromPoint(x, y)) {
      if (at.contains(el)) {
        if ((rgba(styleOf(at).backgroundColor)?.[3] ?? 0) > 0.99) return false;
        continue;
      }
      if (/^(IMG|CANVAS|VIDEO)$/.test(at.tagName)) return true;
    }
    return false;
  }

  const disabled = (el: Element) => !!el.closest(":disabled, [aria-disabled=true], fieldset[disabled]");

  for (const el of Array.from(document.body.querySelectorAll("*"))) {
    if (el === probe || /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|OPTION|BR)$/.test(el.tagName)) continue;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    if (el.closest(".sr-only, [data-keyboard-proxy], [inert]")) continue;
    const box = el.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) continue;
    const style = styleOf(el);
    const inSvg = el instanceof SVGElement;
    const own = Array.from(el.childNodes)
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent ?? "")
      .join("")
      .trim();
    const field =
      /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) &&
      !/^(checkbox|radio|range|file|hidden)$/.test((el as HTMLInputElement).type);
    const empty = field && !(el as HTMLInputElement).value;
    const said = own || (field ? (el as HTMLInputElement).value || (el as HTMLInputElement).placeholder : "");

    if (said) {
      const words = said.replace(/\s+/g, " ").slice(0, 48);
      const family = style.fontFamily.split(",")[0]?.replaceAll('"', "").trim() ?? "";
      if (!/^(Figtree Variable|Fraunces Variable)$/.test(family)) report("font", family, el, words);
      if (style.fontStyle !== "normal") report("font style", style.fontStyle, el, words);
      const weight = Number(style.fontWeight);
      if (family === "Figtree Variable" && (weight < 300 || weight > 900)) report("weight", `${weight}`, el, words);
      report("weight used", `${family.split(" ")[0]} ${weight}`, el, words);
      const size = Number.parseFloat(style.fontSize);
      const line = Number.parseFloat(style.lineHeight);
      const onScale = scale.get(`${size}`);
      if (size < smallest) report("size under the smallest", `${size}px`, el, words);
      else if (onScale === undefined) report("size", `${size}px / ${style.lineHeight}`, el, words);
      else if (Number(onScale) !== line && !(size === 20 && line === 26))
        report("line height", `${size}px / ${style.lineHeight} (scale ${onScale}px)`, el, words);
      if (size < 12) report("micro", `${size}px`, el, words);
      if (/\d/.test(said) && !style.fontVariantNumeric.includes("tabular-nums"))
        report("not tabular", said.replace(/\d+/g, "0").slice(0, 24), el, words);
      // Characters the two faces may not hold.
      const strange = said.replace(/[\u0020-\u024f\u2010-\u2026\u2030-\u203a\s]/g, "");
      if (strange) report("characters", Array.from(new Set(strange)).join(""), el, words);

      const shown = empty ? getComputedStyle(el, "::placeholder") : style;
      const named = tokenFor(shown.color);
      if (!named) report("text colour", shown.color, el, words);
      else if (named.includes("/")) report("text opacity", named, el, words);
      const color = rgba(shown.color);
      if (color && !disabled(el)) {
        const opacity = empty ? Number(shown.opacity) : 1;
        const ratio = contrastOf(el, [color[0], color[1], color[2], color[3] * opacity]);
        if (ratio !== null && ratio < 4.495 && !overPicture(el, box))
          report("contrast", `${ratio.toFixed(2)} ${named ?? shown.color}`, el, words);
      }
    }

    if (inSvg) {
      if (el instanceof SVGGeometryElement) {
        for (const paint of ["fill", "stroke"] as const) {
          const value = style[paint];
          if (value === "none" || value.startsWith("url") || (paint === "stroke" && style.strokeWidth === "0px"))
            continue;
          if (!tokenFor(value))
            report("svg colour", `${paint} ${value}`, el, nameOf(el.closest("button, a, p, h1, h2, h3, li") ?? el));
        }
      } else if (
        el instanceof SVGSVGElement &&
        !disabled(el) &&
        !el.closest("[aria-hidden=true][class*=llustration]")
      ) {
        const color = rgba(style.color);
        if (
          (color && el.querySelector("[fill=currentColor], [stroke=currentColor]")) ||
          el.getAttribute("fill") === "currentColor"
        ) {
          const ratio = color && contrastOf(el, color);
          if (ratio && ratio < 2.995 && !overPicture(el, box))
            report(
              "icon contrast",
              `${ratio.toFixed(2)} ${tokenFor(style.color)}`,
              el,
              nameOf(el.closest("button, a, p, h1, h2, h3, li") ?? el),
            );
        }
      }
      continue;
    }

    // Colours of surfaces: the ones set inline are data (a filament, a person's choice).
    const inline = (el as HTMLElement).style;
    for (const pseudo of [null, "::before", "::after"] as const) {
      const drawn = pseudo ? getComputedStyle(el, pseudo) : style;
      if (pseudo && (drawn.content === "none" || drawn.content === "normal")) continue;
      const where = pseudo ?? "";
      const fill = tokenFor(drawn.backgroundColor);
      if (!fill)
        report(
          "fill",
          `${where}${drawn.backgroundColor}${inline.background || inline.backgroundColor ? " (inline)" : ""}`,
          el,
        );
      else if (fill.includes("/")) report("fill opacity", `${where}${fill}`, el);
      for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
        if (drawn[`border${side}Style`] === "none" || drawn[`border${side}Width`] === "0px") continue;
        const edge = tokenFor(drawn[`border${side}Color`]);
        if (!edge) report("border", `${where}${drawn[`border${side}Color`]}`, el);
        else if (edge !== "transparent")
          report("border used", `${where}${drawn[`border${side}Width`]} ${drawn[`border${side}Style`]} ${edge}`, el);
        break;
      }
      const painted =
        (rgba(drawn.backgroundColor)?.[3] ?? 0) > 0 ||
        drawn.boxShadow !== "none" ||
        drawn.borderTopWidth !== "0px" ||
        drawn.overflow !== "visible" ||
        drawn.backgroundImage !== "none";
      if (painted || el.tagName === "IMG") {
        for (const corner of new Set([
          drawn.borderTopLeftRadius,
          drawn.borderTopRightRadius,
          drawn.borderBottomLeftRadius,
          drawn.borderBottomRightRadius,
        ]))
          if (!radii.has(corner) && Number.parseFloat(corner) < 1000) report("radius", `${where}${corner}`, el);
      }
      const shadow = drawn.boxShadow.replace(/rgba\(0, 0, 0, 0\) 0px 0px 0px 0px(, )?/g, "").replace(/, $/, "");
      if (shadow && shadow !== "none" && !shadows.has(shadow)) {
        // A drawn edge (`ring-1 ring-ink/10`): its width and its colour's name.
        const ring = /^(.+) 0px 0px 0px ([\d.]+px)( inset)?$/.exec(shadow);
        const named = ring && !/\), /.test(shadow) ? tokenFor(ring[1] ?? "") : null;
        report(
          named ? "ring used" : "shadow",
          named ? `${where}${ring?.[2]}${ring?.[3] ?? ""} ${named}` : `${where}${shadow}`,
          el,
        );
      }
      const imageColours = drawn.backgroundImage.startsWith("url")
        ? []
        : (drawn.backgroundImage.match(/(?:rgba?|oklab|color)\([^)]*\)/g) ?? []);
      for (const colour of imageColours)
        if (!tokenFor(colour) && !inline.background) report("gradient", `${where}${colour}`, el);
    }

    if (
      phone &&
      el.matches(
        "a[href], button, [role=switch], [role=radio], [role=checkbox], [role=tab], [role=menuitem], [role=option], input:not([type=hidden]), select, textarea, summary, label:has(input)",
      )
    ) {
      if (
        el.closest("[aria-hidden=true]") ||
        (el.tagName === "A" && style.display === "inline" && el.parentElement?.closest("p"))
      )
        continue;
      if (el.tagName === "A" && el.querySelector("button")) continue;
      if (style.pointerEvents === "none") continue;
      // The control's own box, its touch-target's (an ::after), its label's, each cut by what clips it.
      let width = 0;
      let height = 0;
      let clipped = "";
      for (const element of [el, el.closest("label"), el.tagName === "LABEL" ? null : el.closest("button, a")]) {
        if (!element) continue;
        const rect = element.getBoundingClientRect();
        let [left, top, right, bottom] = [rect.left, rect.top, rect.right, rect.bottom];
        const hit = getComputedStyle(element, "::after");
        if (hit.content !== "none" && hit.position === "absolute" && hit.pointerEvents !== "none") {
          const w = Number.parseFloat(hit.width) || 0;
          const h = Number.parseFloat(hit.height) || 0;
          // It is placed in the nearest positioned box, which for a link stretched over its row is the row.
          let holder: Element = element;
          while (holder.parentElement && styleOf(holder).position === "static") holder = holder.parentElement;
          const within = holder.getBoundingClientRect();
          const x = within.left + within.width / 2;
          const y = within.top + within.height / 2;
          [left, top, right, bottom] = [
            Math.min(left, x - w / 2),
            Math.min(top, y - h / 2),
            Math.max(right, x + w / 2),
            Math.max(bottom, y + h / 2),
          ];
          // What clips it: an ancestor that hides its overflow (one that scrolls sideways clips top and bottom too).
          for (let at: Element | null = holder; at && at !== document.body; at = at.parentElement) {
            const s = styleOf(at);
            if (s.overflowX === "visible" && s.overflowY === "visible") continue;
            const cut = at.getBoundingClientRect();
            const before = [left, top, right, bottom].join();
            // Sideways only (overflow-x-clip) leaves the height alone. What scrolls can be scrolled to.
            const cuts = (overflow: string, scrolls: boolean) =>
              overflow === "hidden" || overflow === "clip" || (overflow !== "visible" && !scrolls);
            if (cuts(s.overflowY, at.scrollHeight > at.clientHeight))
              [top, bottom] = [Math.max(top, cut.top), Math.min(bottom, cut.bottom)];
            if (cuts(s.overflowX, at.scrollWidth > at.clientWidth))
              [left, right] = [Math.max(left, cut.left), Math.min(right, cut.right)];
            if (before !== [left, top, right, bottom].join()) clipped = " (clipped)";
          }
        }
        width = Math.max(width, right - left);
        height = Math.max(height, bottom - top);
      }
      if (width < 43.5 || height < 43.5) report("target", `${Math.round(width)}×${Math.round(height)}${clipped}`, el);
    }
  }
  probe.remove();
  return found;
}

/**
 * Declarations that never apply: for one element of each kind (tag and classes), every rule of our own stylesheet that
 * matches it, each declaration tried as if it won. Where that changes what is drawn, something beat it: an inline style,
 * a library's own stylesheet (the ones in <style>; ours are linked files), or another class on the same element.
 * Runs inside the page, as `strays` does. `known` is what earlier screens already had, answered back with this one's.
 */
export function lostRules(known: string[]): { found: Stray[]; seen: string[] } {
  const found: Stray[] = [];
  interface Rule {
    selector: string;
    style: CSSStyleDeclaration;
    ours: boolean;
    conditional: boolean;
  }
  const rules: Rule[] = [];
  const collect = (list: CSSRuleList, ours: boolean, conditional: boolean, parent: string) => {
    for (const rule of Array.from(list)) {
      if (rule instanceof CSSMediaRule) {
        if (matchMedia(rule.conditionText).matches) collect(rule.cssRules, ours, true, parent);
      } else if (rule instanceof CSSStyleRule) {
        const selector = parent ? rule.selectorText.replaceAll("&", `:is(${parent})`) : rule.selectorText;
        // States and drawn parts (:hover, ::after) are not the element at rest.
        if (!/::|:hover|:active|:focus|:disabled/.test(selector.replace(/\\./g, "")))
          rules.push({ selector, style: rule.style, ours, conditional });
        collect(rule.cssRules, ours, conditional, selector);
      } else if (rule instanceof CSSContainerRule) {
        // Whether it holds depends on the element's own container, which only the browser knows: it may be what wins.
        collect(rule.cssRules, ours, true, parent);
      } else if (rule instanceof CSSSupportsRule) {
        if (CSS.supports(rule.conditionText)) collect(rule.cssRules, ours, conditional, parent);
      } else if ("cssRules" in rule && !(rule instanceof CSSKeyframesRule)) {
        // Layers. A nested declarations rule has only a style.
        collect((rule as CSSGroupingRule).cssRules, ours, conditional, parent);
      } else if ("style" in rule && parent && !(rule instanceof CSSFontFaceRule)) {
        rules.push({ selector: parent, style: (rule as CSSStyleRule).style, ours, conditional });
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      collect(sheet.cssRules, sheet.ownerNode instanceof HTMLLinkElement, false, "");
    } catch {
      // Another site's stylesheet: not ours, and not readable.
    }
  }
  const seen = new Set(known);
  /**
   * What a rule declares. A shorthand with a var() in it (`padding: calc(var(--spacing) * 2)`, as Tailwind writes them)
   * leaves every longhand of it empty, so it is read by the name it was written with.
   */
  const declared = new Map<Rule, string[]>();
  const propertiesOf = (rule: Rule) => {
    const known = declared.get(rule);
    if (known) return known;
    const written = Array.from(rule.style.cssText.matchAll(/(?:^|;\s*)([a-z-]+):/g), ([, name]) => name as string);
    const names = [...new Set([...Array.from(rule.style), ...written])].filter((name) =>
      rule.style.getPropertyValue(name),
    );
    declared.set(rule, names);
    return names;
  };
  const matching = (el: Element, rule: Rule) => {
    try {
      return el.matches(rule.selector);
    } catch {
      return false;
    }
  };
  for (const el of Array.from(document.body.querySelectorAll<HTMLElement>("*"))) {
    if (!(el instanceof HTMLElement) || !el.checkVisibility()) continue;
    const library = Array.from(el.attributes)
      .map((a) => a.name)
      .filter((name) => /^data-(sonner|vaul|radix|styled|state)/.test(name))
      .join();
    const signature = `${el.tagName}|${el.className}|${library}|${el.style.length > 0}`;
    if (seen.has(signature)) continue;
    seen.add(signature);
    const matched = rules.filter((rule) => matching(el, rule));
    const before = el.getAttribute("style");
    const inline = new Set(Array.from(el.style));
    el.style.setProperty("transition", "none", "important");
    const drawn = getComputedStyle(el);
    const draws = (rule: Rule, property: string) => {
      el.style.setProperty(property, rule.style.getPropertyValue(property), "important");
      const value = drawn.getPropertyValue(property);
      el.setAttribute("style", before ?? "");
      el.style.setProperty("transition", "none", "important");
      return value;
    };
    for (const rule of matched) {
      if (!rule.ours || rule.conditional) continue;
      for (const property of propertiesOf(rule)) {
        if (property.startsWith("--") || property.startsWith("transition") || property.startsWith("animation"))
          continue;
        const wanted = rule.style.getPropertyValue(property);
        const now = drawn.getPropertyValue(property);
        const had = el.style.getPropertyValue(property);
        const priority = el.style.getPropertyPriority(property);
        // `inline` lists longhands: a shorthand is asked for by its own name.
        const isInline = inline.has(property) || had !== "";
        el.style.setProperty(property, wanted, "important");
        const then = drawn.getPropertyValue(property);
        if (had) el.style.setProperty(property, had, priority);
        else {
          // Taking a shorthand off again takes the element's own longhands with it: back to what it had.
          el.setAttribute("style", before ?? "");
          el.style.setProperty("transition", "none", "important");
        }
        if (then === now) continue;
        const beatenBy = matched.find((other) => !other.ours && other.style.getPropertyValue(property));
        const single = /^\.(?:[\w-]|\\.)+$/;
        const rivals = matched.filter(
          (other) =>
            other !== rule &&
            other.ours &&
            // The same class twice is a colour and the fallback for browsers without color-mix.
            other.selector !== rule.selector &&
            !other.conditional &&
            !rule.conditional &&
            single.test(other.selector) &&
            single.test(rule.selector) &&
            other.style.getPropertyValue(property),
        );
        // A shorthand can differ for one side set on purpose (`px-3 pl-1`): its winner is the class that is drawn whole.
        const whole = Array.from(rule.style).includes(property);
        const winner = whole ? rivals[0] : rivals.find((other) => draws(other, property) === now);
        // A responsive class (md:, @3xl:) beats the plain one on purpose.
        if (
          !isInline &&
          !beatenBy &&
          matched.some((r) => r.ours && r.conditional && r.style.getPropertyValue(property))
        )
          continue;
        const classes = Array.from(el.classList);
        const at = ({ selector }: Rule) => classes.indexOf(selector.slice(1).replaceAll("\\", ""));
        const kind = isInline
          ? "loses to inline"
          : beatenBy
            ? "loses to a library"
            : winner
              ? // `cn` only joins: of two classes for one property the stylesheet's order picks, not the caller's.
                at(rule) > at(winner)
                ? "an override that loses"
                : "loses to another class"
              : null;
        if (!kind) continue;
        found.push({
          kind,
          value: `${rule.selector.slice(0, 90)} { ${property}: ${wanted.slice(0, 60)} } drawn ${now.slice(0, 60)}${beatenBy ? ` by ${beatenBy.selector.slice(0, 90)}` : winner ? ` by ${winner.selector}` : ""}`,
          component: `${el.tagName.toLowerCase()} ${library}`,
          text: (el.textContent ?? "").trim().slice(0, 40),
          classes: el.className.slice(0, 160),
        });
      }
    }
    if (before === null) el.removeAttribute("style");
    else el.setAttribute("style", before);
  }
  return { found, seen: Array.from(seen) };
}
