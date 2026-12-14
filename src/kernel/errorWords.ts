/**
 * Plain words for the geometry engine's own failures. OpenCascade's errors arrive as its C++ names
 * ("Standard_ConstructionError", "StdFail_NotDone", "BRepAlgoAPI_Cut failed"…), which mean nothing to people: they're never
 * shown. Pure (no OpenCascade), so it can be tested; `describeError` in engine.ts and the worker go through it.
 */

/** Text that is the engine talking to itself (OpenCascade class names, JavaScript binding errors), not to people. */
const INTERNAL = /Standard_|StdFail_|BRep[A-Za-z]*_|BRepAlgo|BRepBuilder|BRepOffset|BRepFill|BRepPrim|Geom2?d?_|GeomAPI|TopoDS|TopExp|gp_|Precision::|Adaptor[23]d|ShapeFix|ShapeUpgrade|BindingError|is not a function|Cannot read propert|undefined is not|null is not|RuntimeError|unreachable|memory access out of bounds|Aborted\(|OCC_/;

/** True when `text` reads as the engine's internals rather than a message written for people. */
export function isInternalText(text: string): boolean {
  return INTERNAL.test(text);
}

/** A short plain hint for an OpenCascade failure kind (none when there's nothing useful to say). */
export function hintFor(type: string): string | null {
  if (/ConstructionError|DomainError|NotDone|OutOfRange|NullObject|TypeMismatch|NoSuchObject/.test(type))
    return "The shapes involved don't fit together that way — try other faces or edges, or a smaller size.";
  if (/OutOfMemory|bad_alloc/.test(type)) return "The geometry engine ran out of memory. Save your work and reload the page.";
  return null;
}

/**
 * What to tell people for an error from the engine: its own message when that was written for people, else the
 * `fallback` (what couldn't be done), with a plain hint for the failure kind when there is one.
 */
export function plainEngineMessage(message: string | null | undefined, fallback: string, type?: string | null): string {
  const said = (message ?? "").trim();
  if (said && !isInternalText(said) && !type) return said;
  const hint = hintFor(`${type ?? ""} ${said}`);
  return hint ? `${fallback} ${hint}` : fallback;
}
