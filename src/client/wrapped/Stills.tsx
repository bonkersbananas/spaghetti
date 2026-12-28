import { type InventedPhoto, inventedDocument } from "@shared/wrapped/invented";
import { useMemo, useRef } from "react";
import { Section } from "../routes/_app/-styleguide/shared";
import "./wrapped.css";
import { type Scaled, Sheet } from "./Story.tsx";
import { SLIDES } from "./slides/index.ts";

const page: Scaled = { scale: 0.44, left: 0, height: 844, top: 86, bottom: 34 };
const noPhotos = (_: InventedPhoto) => null;

/** Every slide of 2026 Wrapped as it is once drawn, for the styleguide: the invented story, with its photos gone. */
export default function Stills() {
  const slides = useMemo(() => {
    const story = inventedDocument(noPhotos);
    return SLIDES.map((make) => make(story));
  }, []);
  const showing = useRef(null);
  return (
    <Section
      id="wrapped"
      title="2026 Wrapped"
      note="The year's story, for phones, until January 6 (src/client/wrapped). It has its own colours, its own face and one material, the strand; none of it is for the rest of the app. Here with invented words, and a coil where a photo is gone."
    >
      <div className="flex flex-wrap gap-3">
        {slides.map((slide, index) => (
          <div
            key={slide.id}
            className="wr-still"
            style={{ width: 390 * page.scale, height: page.height * page.scale, background: slide.ground }}
          >
            <Sheet
              layer={{ key: index, index, state: "showing" }}
              slide={slide}
              count={slides.length}
              page={page}
              still
              showing={showing}
              before={() => null}
            />
          </div>
        ))}
      </div>
    </Section>
  );
}
