/**
 * The Strength check panel's own state: which part, the faces held still and pushed on, the force, the material and the
 * last result. A check, not part of the design: never saved in the file or undone; it lasts while the page is open.
 */
import { create } from "zustand";

import type { LoadDirection, StrengthOk } from "../analysis/strength";
import type { Detail } from "../analysis/voxelise";
import { useStore } from "../model/store";
import { useLaserPanel } from "./laserState";
import { usePrintPanel } from "./printState";
import { stopStrength } from "./strengthRunner";

export type StrengthPicking = "fixed" | "load" | null;

export interface StrengthPanelState {
  open: boolean;
  partId: string | null;
  /** Face numbers (the part's faceGroups) held still / pushed on. */
  fixed: number[];
  loads: number[];
  /** What the next face click does. */
  picking: StrengthPicking;
  /** The force as typed, and whether it's newtons or a mass in kg hung on it. */
  amount: string;
  unit: "N" | "kg";
  direction: LoadDirection;
  /** A material key, or "own" = the part's own material. */
  material: string;
  detail: Detail;
  running: boolean;
  progress: number;
  words: string;
  result: StrengthOk | null;
  error: string | null;
  /** What the result was worked out for (the part's mesh object), so a rebuilt part says it's out of date. */
  checked: unknown;
  /** The view: stress colours, or the part bent (exaggerated) and coloured by how far it moves. */
  view: "stress" | "bend";
}

export const STRENGTH_START: Omit<StrengthPanelState, "open"> = {
  partId: null,
  fixed: [],
  loads: [],
  picking: null,
  amount: "10",
  unit: "N",
  direction: "push",
  material: "own",
  detail: "usual",
  running: false,
  progress: 0,
  words: "",
  result: null,
  error: null,
  checked: null,
  view: "stress",
};

export const useStrengthPanel = create<StrengthPanelState>(() => ({ open: false, ...STRENGTH_START }));

/** Open or close the panel. It sits where the Section, 3D print and Laser panels do, so it closes them. */
export function toggleStrength(open = !useStrengthPanel.getState().open): void {
  if (open) {
    if (useStore.getState().section) useStore.getState().setSection(null);
    if (usePrintPanel.getState().open) usePrintPanel.setState({ open: false, picking: false });
    if (useLaserPanel.getState().open) useLaserPanel.setState({ open: false });
    // Start on the part picked, else the only part shown.
    const s = useStore.getState();
    const now = useStrengthPanel.getState();
    const picked = s.selectedParts[0] ?? s.selection.find((i) => i.kind === "face")?.partId ?? null;
    if (picked && picked !== now.partId) useStrengthPanel.setState({ ...STRENGTH_START, partId: picked, picking: "fixed" });
    else if (!now.partId) useStrengthPanel.setState({ picking: "fixed" });
  } else {
    stopStrength();
    useStrengthPanel.setState({ running: false, picking: null });
  }
  useStrengthPanel.setState({ open });
}

/** Add or take away a face from the held / pushed list (a face is never both). */
export function toggleStrengthFace(partId: string, face: number, as: "fixed" | "load"): void {
  useStrengthPanel.setState((s) => {
    const fresh = s.partId !== partId;
    const fixed = fresh ? [] : s.fixed.slice();
    const loads = fresh ? [] : s.loads.slice();
    const list = as === "fixed" ? fixed : loads;
    const other = as === "fixed" ? loads : fixed;
    const at = list.indexOf(face);
    if (at >= 0) list.splice(at, 1);
    else {
      list.push(face);
      const o = other.indexOf(face);
      if (o >= 0) other.splice(o, 1);
    }
    return { partId, fixed, loads, ...(fresh ? { result: null, error: null } : {}) };
  });
}

// Another panel in the same place, a section view or leaving the Part Studio closes it.
useStore.subscribe((s, prev) => {
  if (!useStrengthPanel.getState().open) return;
  if ((s.section && !prev.section) || s.activeTab !== prev.activeTab) toggleStrength(false);
});
usePrintPanel.subscribe((s, prev) => {
  if (s.open && !prev.open && useStrengthPanel.getState().open) toggleStrength(false);
});
useLaserPanel.subscribe((s, prev) => {
  if (s.open && !prev.open && useStrengthPanel.getState().open) toggleStrength(false);
});
