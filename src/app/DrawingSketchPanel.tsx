/**
 * The drawing sheet's sketch shapes and pictures in the app: Insert image
 * (a PNG, JPEG or SVG file, drawn on white, shrunk and kept in the drawing),
 * the selected shape's / picture's settings, and the look new shapes start
 * with (session only). The shapes themselves are pure: drawing/sheetSketch.ts
 * and drawing/sheetImage.ts.
 */
import { create } from "zustand";
import type { Drawing, DrawingNote, SheetSketch } from "../model/types";
import { putNote } from "../drawing/drawing";
import { SHEETS } from "../drawing/sheet";
import { SKETCH_WEIGHTS, USUAL_HATCH_ANGLE, USUAL_HATCH_SPACING, USUAL_WEIGHT, weightOf } from "../drawing/sheetSketch";
import { bytesBase64, imageNote, MOST_IMAGE_TEXT, NEW_IMAGE_WIDTH, onWhite, pngFile, pngRows, resizedImage, shrunkSize } from "../drawing/sheetImage";
import { newId } from "../model/document";
import { useStore } from "../model/store";
import { pickFile } from "./sketchActions";

/** How new sketch lines look (the last weight and dash chosen). */
export const useSketchLook = create<{ weight: number; dashed: boolean }>(() => ({ weight: USUAL_WEIGHT, dashed: false }));

type Change = (fn: (d: Drawing) => Drawing) => void;

/** Deflate with the browser's own compressor (zlib format, as PNG wants). */
async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes.slice().buffer as ArrayBuffer]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A picture file drawn on white paper, shrunk, as a PNG (or, for a photo, a JPEG) data URL. */
export async function pictureFromFile(file: File): Promise<{ src: string; px: [number, number] }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((done, fail) => {
      img.onload = () => done();
      img.onerror = () => fail(new Error("unreadable"));
      img.src = url;
    });
    // (An SVG without a size of its own is drawn 600 px across.)
    const w0 = img.naturalWidth || 600;
    const h0 = img.naturalHeight || Math.round((w0 * (img.height || 1)) / (img.width || 1)) || 600;
    const [w, h] = shrunkSize(w0, h0);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext("2d");
    if (!g) throw new Error("no canvas");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, w, h);
    g.drawImage(img, 0, 0, w, h);
    if (/jpe?g$/i.test(file.type) || /\.jpe?g$/i.test(file.name)) return { src: canvas.toDataURL("image/jpeg", 0.92), px: [w, h] };
    const rgb = onWhite(g.getImageData(0, 0, w, h).data);
    const png = pngFile(w, h, await deflate(pngRows(w, h, rgb)));
    return { src: `data:image/png;base64,${bytesBase64(png)}`, px: [w, h] };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Insert image: choose a picture, put it at the sheet's top left (selected, ready to drag). */
export function insertSheetImage(change: Change) {
  pickFile("image/png,image/jpeg,image/svg+xml,.png,.jpg,.jpeg,.svg", (file) => {
    const s = useStore.getState();
    if (file.size > 30 * 1024 * 1024) {
      s.showToast("That picture is too big (over 30 MB).", "error");
      return;
    }
    pictureFromFile(file).then(
      ({ src, px }) => {
        if (src.length > MOST_IMAGE_TEXT) {
          useStore.getState().showToast("That picture is too detailed to keep in the drawing. Try a smaller one.", "error");
          return;
        }
        const id = newId("nt");
        change((d) => {
          const [W, H] = SHEETS[d.sheet];
          return putNote(d, imageNote(id, [20, H - 20], src, px, Math.min(NEW_IMAGE_WIDTH, W / 3)));
        });
        const st = useStore.getState();
        st.setDrawingTool("select");
        st.selectDim(id);
        st.showToast("Picture added at the top left. Drag it where you want it (into the title block…); drag its corner to make it bigger or smaller.", "success");
      },
      () => useStore.getState().showToast("That file couldn't be read as a picture (PNG, JPEG or SVG).", "error"),
    );
  });
}

const weightLabel = (w: number) => `${w} mm${w === USUAL_WEIGHT ? " (usual)" : ""}`;

/** The selected sketch shape's settings: line weight and dashes, or the hatching's spacing and angle. */
export function SketchNoteProperties({ note, change }: { note: DrawingNote & { sketch: SheetSketch }; change: Change }) {
  const k = note.sketch;
  const set = (patch: Partial<SheetSketch>) => change((d) => putNote(d, { ...note, sketch: { ...k, ...patch } }));
  if (k.kind === "hatch") {
    return (
      <section className="panel-section">
        <h3>Hatched area</h3>
        <div className="drawing-field">
          <label htmlFor="hatch-spacing">Spacing (mm)</label>
          <select id="hatch-spacing" value={k.spacing ?? USUAL_HATCH_SPACING} onChange={(e) => set({ spacing: Number(e.target.value) })}>
            {[1, 1.5, 2, 2.5, 3, 4, 5].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <div className="drawing-field">
          <label htmlFor="hatch-angle">Angle</label>
          <select id="hatch-angle" value={k.angle ?? USUAL_HATCH_ANGLE} onChange={(e) => set({ angle: Number(e.target.value) })}>
            {[0, 30, 45, 60, 90, 120, 135, 150].map((v) => (
              <option key={v} value={v}>
                {v}°
              </option>
            ))}
          </select>
        </div>
        <p className="dialog-hint">It fills the area that was round your click. Drag it to move it; Delete removes it.</p>
      </section>
    );
  }
  const name = k.kind === "rect" ? "rectangle" : k.kind;
  return (
    <section className="panel-section">
      <h3>Selected {name}</h3>
      <div className="drawing-field">
        <label htmlFor="sketch-weight">Line weight</label>
        <select
          id="sketch-weight"
          value={weightOf(k)}
          onChange={(e) => {
            const weight = Number(e.target.value);
            useSketchLook.setState({ weight });
            set({ weight: weight === USUAL_WEIGHT ? undefined : weight });
          }}
        >
          {SKETCH_WEIGHTS.map((w) => (
            <option key={w} value={w}>
              {weightLabel(w)}
            </option>
          ))}
        </select>
      </div>
      <label className="check-row">
        <input
          type="checkbox"
          checked={!!k.dashed}
          onChange={(e) => {
            useSketchLook.setState({ dashed: e.target.checked });
            set({ dashed: e.target.checked || undefined });
          }}
        />
        Dashed
      </label>
      <p className="dialog-hint">Drag it to move it; Delete removes it. New lines you draw look the same.</p>
    </section>
  );
}

/** The selected picture's size (it keeps its proportions). */
export function ImageNoteProperties({ note, change }: { note: DrawingNote & { image: NonNullable<DrawingNote["image"]> }; change: Change }) {
  const img = note.image;
  return (
    <section className="panel-section">
      <h3>Selected picture</h3>
      <div className="drawing-field">
        <label htmlFor="image-width">Width (mm)</label>
        <input
          id="image-width"
          type="number"
          min={2}
          step={1}
          defaultValue={img.w}
          key={img.w}
          onBlur={(e) => {
            const w = Number(e.target.value);
            if (Number.isFinite(w) && w > 0 && w !== img.w) change((d) => putNote(d, { ...note, image: resizedImage(img, w) }));
          }}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
      </div>
      <p className="muted small">
        {img.w} × {img.h} mm ({img.px[0]} × {img.px[1]} pixels)
      </p>
      <p className="dialog-hint">Drag it to move it; drag its corner square to make it bigger or smaller (it keeps its shape). Delete removes it. It's in the PDF and SVG; a DXF gets its outline.</p>
    </section>
  );
}
