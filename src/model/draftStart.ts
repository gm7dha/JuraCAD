/**
 * What a new Draft starts with from the faces selected (Onshape's: the faces picked are the faces to taper, the neutral
 * plane chosen next). One flat face lying square to the usual pull (flat to Top) can't be tapered from Top: it's taken
 * as the neutral plane instead, and the faces to taper are clicked next — never a dialog that opens on an error.
 */
import type { TopoPick } from "../geometry/topoRef";
import { planeOnFace, type SketchPlane } from "../sketch/planes";

export function draftStart(picks: readonly TopoPick[], partName = "part"): { picks: TopoPick[]; neutral?: SketchPlane } {
  const faces = picks.filter((p) => p.ref.kind === "face");
  if (faces.length === 1) {
    const ref = faces[0].ref;
    if (ref.kind === "face" && ref.surface === "PLANE" && Math.abs(ref.normal[2]) > 0.9999) {
      return { picks: [], neutral: planeOnFace(ref.normal, ref.center, `Face of ${partName}`, faces[0]) };
    }
  }
  return { picks: faces };
}
