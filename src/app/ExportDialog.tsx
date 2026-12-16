import { useMemo, useState } from "react";

import { getKernel } from "../kernel/connect";
import type { CheckReport } from "../model/checkReport";
import { useDocument, activeAssembly, studioParts, useStore } from "../model/store";
import type { MeshQuality } from "../model/types";
import { runCheck, ReportView } from "./CheckDialog";
import { downloadFile, safeFileName } from "./download";
import { Icons } from "./icons";
import { Modal } from "./Modal";
import { openLaser } from "./laserState";
import { instancesForKernel } from "./assemblySolve";
import { solveWithParts } from "../assembly/mates";
import { stepTree } from "../assembly/stepTree";
import { cutsInsideSubAssemblies, FLAT_STEP_NOTE } from "../assembly/placed";
import { exportColours } from "../model/finishes";
import { zipStored } from "../geometry/threeMf";
import { faceColoursForExport, filamentsFor, filamentsNote, lostFacesNote } from "../model/faceColours";

const QUALITY: { value: MeshQuality; label: string; hint: string }[] = [
  { value: "coarse", label: "Coarse", hint: "Small file, visible facets on curves" },
  { value: "normal", label: "Normal", hint: "Good for most uses" },
  { value: "fine", label: "Fine", hint: "Smoothest curves, larger file" },
];

export type ExportFormat = "step" | "stl" | "3mf" | "obj" | "glb";

const FORMATS: { value: ExportFormat; label: string; hint: string }[] = [
  {
    value: "step",
    label: "STEP (.step)",
    hint: "The exact shape — curves stay perfectly round. What machine shops and most manufacturers ask for (metal, nylon, moulding…).",
  },
  {
    value: "stl",
    label: "STL (.stl)",
    hint: "The shape as small triangles. For 3D printing and slicers, and services that ask for STL.",
  },
  {
    value: "3mf",
    label: "3MF (.3mf)",
    hint: "Triangles too, but tidier: keeps part names and is preferred by modern slicers (Bambu, Prusa, Cura).",
  },
  {
    value: "obj",
    label: "OBJ (.obj + .mtl)",
    hint: "Triangles with each part's colour, for Blender and other 3D programs. Saved as a .zip holding the .obj and its .mtl colour file.",
  },
  {
    value: "glb",
    label: "glTF (.glb)",
    hint: "One file with colours and finishes (shiny, metal, see-through) — for web viewers, AR, games and rendering.",
  },
];

type Stage = { kind: "options" } | { kind: "working"; text: string } | { kind: "warning"; report: CheckReport };

/** Shared empty list (a selector must not return a new array each time). */
const NO_PARTS: string[] = [];

export function ExportDialog() {
  const doc = useDocument();
  const asm0 = activeAssembly(useStore.getState());
  // The Part Studio on show, or the copies placed in the assembly on show.
  const asm = useStore(activeAssembly);
  const allParts = useStore((s) => s.parts);
  const studio = useStore(studioParts);
  const assemblies = useStore((s) => s.history.present.assemblies);
  // Parts inside sub-assemblies come too, each in its place.
  const instances = useMemo(() => (asm ? instancesForKernel(asm, allParts, assemblies) : null), [asm, allParts, assemblies]);
  const parts = instances ?? studio;
  const openDialog = useStore((s) => s.openDialog);
  const showToast = useStore((s) => s.showToast);
  // Several parts picked in the Parts list: start with just those.
  const picked = useStore((s) => (asm0 ? NO_PARTS : s.selectedParts));
  const [which, setWhich] = useState<string>(() => (picked.length > 1 ? "selected" : "all"));
  const [quality, setQuality] = useState<MeshQuality>("normal");
  const [format, setFormat] = useState<ExportFormat>("step");
  const [fileName, setFileName] = useState(() => safeFileName(asm0 ? `${doc.name} ${asm0.name}` : doc.name));
  const [stage, setStage] = useState<Stage>({ kind: "options" });
  const [error, setError] = useState<string | null>(null);

  const close = () => openDialog(null);
  const partIds = instances ? [] : which === "all" ? parts.map((p) => p.id) : which === "selected" ? picked : [which];
  // In an assembly: every copy, or just the one chosen.
  const chosenInstances = instances ? (which === "all" ? instances : instances.filter((i) => i.id === which)) : undefined;

  // Faces with colours of their own: a multi-colour 3MF (and face colours in STEP).
  const faceColours = faceColoursForExport(doc);
  const filamentGuess = faceColours ? filamentsFor(doc, instances ? [...new Set(instances.map((i) => i.partId.split("@")[0]))] : partIds) : 0;

  const doExport = async () => {
    setError(null);
    setStage({ kind: "working", text: `Creating ${format.toUpperCase()}…` });
    try {
      if (format === "step") {
        // A whole assembly keeps its structure (sub-assemblies, each part once, every copy placed), as Onshape's STEP files do.
        const solvedAll = asm && which === "all" ? solveWithParts(asm, allParts, { assemblies }) : null;
        // (Parts inside sub-assemblies cut by assembly features: every part on its own instead — said below.)
        const flat = !!asm && !!solvedAll && cutsInsideSubAssemblies(asm, allParts, assemblies ?? []);
        const tree = asm && solvedAll && !flat ? stepTree(asm, allParts, solvedAll.placements, assemblies ?? [], solvedAll.inner) : null;
        const { step, partCount, cutNotes } = await getKernel().exportStep(partIds, exportColours(doc), chosenInstances, tree ?? undefined, faceColours);
        const name = `${safeFileName(fileName, "juracad")}.step`;
        downloadFile(step, name, "model/step");
        showToast(`Saved ${name} (${partCount === 1 ? "1 part" : `${partCount} parts`})${flat ? `. ${FLAT_STEP_NOTE}` : ""}${cutNotes?.length ? `. Problem: ${cutNotes.join(" ")}` : ""}`, cutNotes?.length ? "error" : "success");
      } else if (format === "3mf") {
        const { data, triangleCount, cutNotes, filaments, lostFaces } = await getKernel().export3mf(partIds, quality, doc.name, exportColours(doc), chosenInstances, faceColours);
        const name = `${safeFileName(fileName, "juracad")}.3mf`;
        downloadFile(data, name, "model/3mf");
        const colourNote = filaments ? `. ${filamentsNote(filaments)}${lostFaces ? ` ${lostFacesNote(lostFaces)}` : ""}` : "";
        showToast(`Saved ${name} (${triangleCount.toLocaleString()} triangles)${colourNote}${cutNotes?.length ? `. Problem: ${cutNotes.join(" ")}` : ""}`, cutNotes?.length ? "error" : "success");
      } else if (format === "obj") {
        const base = safeFileName(fileName, "juracad");
        const { obj, mtl, triangleCount, cutNotes } = await getKernel().exportObj(partIds, quality, doc.name, `${base}.mtl`, exportColours(doc), doc.finishes ?? {}, chosenInstances, faceColours);
        const zip = zipStored([{ name: `${base}.obj`, data: obj }, { name: `${base}.mtl`, data: mtl }]);
        const name = `${base}.zip`;
        downloadFile(zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer, name, "application/zip");
        showToast(`Saved ${name} (${base}.obj and ${base}.mtl, ${triangleCount.toLocaleString()} triangles)${cutNotes?.length ? `. Problem: ${cutNotes.join(" ")}` : ""}`, cutNotes?.length ? "error" : "success");
      } else if (format === "glb") {
        const { data, triangleCount, cutNotes } = await getKernel().exportGlb(partIds, quality, doc.name, exportColours(doc), doc.finishes ?? {}, chosenInstances, faceColours);
        const name = `${safeFileName(fileName, "juracad")}.glb`;
        downloadFile(data, name, "model/gltf-binary");
        showToast(`Saved ${name} (${triangleCount.toLocaleString()} triangles)${cutNotes?.length ? `. Problem: ${cutNotes.join(" ")}` : ""}`, cutNotes?.length ? "error" : "success");
      } else {
        const { stl, triangleCount, cutNotes } = await getKernel().exportStl(partIds, quality, chosenInstances);
        const name = `${safeFileName(fileName, "juracad")}.stl`;
        downloadFile(stl, name, "model/stl");
        showToast(`Saved ${name} (${triangleCount.toLocaleString()} triangles)${cutNotes?.length ? `. Problem: ${cutNotes.join(" ")}` : ""}`, cutNotes?.length ? "error" : "success");
      }
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStage({ kind: "options" });
    }
  };

  /** Check first, as agreed in the design: only export straight away when everything is fine. */
  const checkThenExport = async () => {
    setError(null);
    setStage({ kind: "working", text: "Checking the model…" });
    try {
      const report = await runCheck();
      const relevant = which === "all" || instances ? report : { ...report, parts: report.parts.filter((p) => partIds.includes(p.partId)) };
      const level = relevant.parts.some((p) => p.level === "error")
        ? "error"
        : relevant.parts.some((p) => p.level === "warn") || report.level === "warn"
          ? "warn"
          : "ok";
      if (level === "ok") await doExport();
      else setStage({ kind: "warning", report: { ...relevant, level } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStage({ kind: "options" });
    }
  };

  if (stage.kind === "warning") {
    return (
      <Modal
        title="Before you export"
        onClose={close}
        footer={
          <>
            <button className="text-button" onClick={() => setStage({ kind: "options" })}>
              Back
            </button>
            <button className="primary-button" onClick={doExport}>
              Export anyway
            </button>
          </>
        }
      >
        <ReportView report={stage.report} />
      </Modal>
    );
  }

  const working = stage.kind === "working";
  return (
    <Modal
      title="Export"
      onClose={close}
      footer={
        <>
          <button className="text-button" onClick={close}>
            Cancel
          </button>
          <button className="primary-button" onClick={checkThenExport} disabled={working || parts.length === 0}>
            <Icons.Export size={18} /> {working ? stage.text : "Check & export"}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label htmlFor="export-parts">Parts</label>
        <select id="export-parts" value={which} onChange={(e) => setWhich(e.target.value)} disabled={working}>
          <option value="all">{asm ? `The whole assembly (${parts.length} parts, in place) in one file` : `All parts (${parts.length}) in one file`}</option>
          {picked.length > 1 && <option value="selected">The {picked.length} selected parts in one file</option>}
          {parts.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} only
            </option>
          ))}
        </select>

        <span className="form-label">Format</span>
        <div className="quality-options" role="radiogroup" aria-label="Format">
          {FORMATS.map((f) => (
            <label key={f.value} className={`quality-option${format === f.value ? " selected" : ""}`}>
              <input
                type="radio"
                name="format"
                value={f.value}
                checked={format === f.value}
                onChange={() => setFormat(f.value)}
                disabled={working}
              />
              <span className="quality-label">{f.label}</span>
              <span className="quality-hint">{f.hint}</span>
            </label>
          ))}
        </div>

        {format === "3mf" && filamentGuess > 1 && (
          <p className="dialog-note">
            Some faces have colours of their own, so this 3MF is a multi-colour print for Bambu Studio: about {filamentGuess} filaments, one per colour (each part's own colour, then the face colours, painted on).
            Load them in that order in your AMS.
          </p>
        )}
        {format !== "step" && <span className="form-label">Quality</span>}
        {format !== "step" && (
        <div className="quality-options" role="radiogroup" aria-label="Quality">
          {QUALITY.map((q) => (
            <label key={q.value} className={`quality-option${quality === q.value ? " selected" : ""}`}>
              <input
                type="radio"
                name="quality"
                value={q.value}
                checked={quality === q.value}
                onChange={() => setQuality(q.value)}
                disabled={working}
              />
              <span className="quality-label">{q.label}</span>
              <span className="quality-hint">{q.hint}</span>
            </label>
          ))}
        </div>
        )}

        <label htmlFor="export-name">File name</label>
        <div className="param-input">
          <input id="export-name" value={fileName} onChange={(e) => setFileName(e.target.value)} disabled={working} />
          <span className="unit">.{format === "obj" ? "zip" : format}</span>
        </div>
      </div>
      <p className="muted small">
        Units are millimetres. JuraCAD checks the model before saving and warns you about any problems. Not sure which
        format? Send STEP — almost every manufacturer can use it.
      </p>
      {!asm && (
        <p className="muted small">
          Cutting on a laser?{" "}
          <button
            type="button"
            className="text-button inline-link"
            onClick={() => {
              close();
              openLaser();
            }}
          >
            Export for laser
          </button>{" "}
          saves flat outlines as SVG or DXF instead.
        </p>
      )}
      {error && <p className="dialog-error">{error}</p>}
    </Modal>
  );
}
