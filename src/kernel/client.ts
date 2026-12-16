import type { EdgeRef, FaceRef, TopoPick } from "../geometry/topoRef";
import type { SketchPlane } from "../sketch/planes";
import type { RefEdge } from "../sketch/links";
import type { Feature, MeshQuality, ViewKind } from "../model/types";
import type { BreakOutRequest, SectionRequest } from "../drawing/sections";
import type { PrintPartResult } from "../model/printCheck";
import type { LaserOutline, LaserSource } from "../laser/sources";
import type { AssemblyCutsResult, CheckResult, ContactMeasure, DeleteFaceBlockers, ExportResult, FilamentColours, InstanceInput, Measurement, PartMesh, PrintCheckPart, PrintCheckSettings, PrintExportResult, StepResult, StepTree, StudioInput, ThreeMfResult, ObjResult, GlbResult, ViewProjection, FromWorker, KernelRequest, KernelResponseBody, RebuildResult, ToWorker } from "./protocol";
import { NO_REBUILD_CACHE } from "./protocol";
import { STOPPED_CALL } from "./engineCrash";

/**
 * Main-thread handle on the geometry worker. Every call returns a promise.
 * Rebuilds are "latest wins": while one is running, newer requests replace
 * each other and only the most recent is sent when the worker is free.
 */
export class KernelClient {
  readonly ready: Promise<void>;
  private readonly worker: Worker;
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (body: KernelResponseBody) => void; reject: (e: Error) => void }>();

  private rebuildRunning = false;
  private queuedRebuild: { studios: StudioInput[]; variables: Record<string, number>; partNames: Record<string, string>; onDone: (r: RebuildResult | Error) => void } | null = null;
  private idleWaiters: (() => void)[] = [];
  private started = false;
  /** Set once the engine has stopped part-way through (see engineCrash.ts): every call then fails at once. */
  stopped: string | null = null;

  /** `onStopped`: the worker died, or OpenCascade crashed, after it had started (not while loading). */
  constructor(private readonly onStopped?: (reason: string) => void) {
    this.worker = new Worker(new URL("./kernel.worker.ts", import.meta.url), { type: "module", name: "juracad-geometry" });
    // Keep nothing between rebuilds, when asked (handled by the worker before any request).
    if (rebuildCacheOff()) this.worker.postMessage(NO_REBUILD_CACHE);

    let markReady: () => void;
    let markFailed: (e: Error) => void;
    this.ready = new Promise<void>((resolve, reject) => {
      markReady = resolve;
      markFailed = reject;
    });

    this.worker.onmessage = (event: MessageEvent<FromWorker>) => {
      const msg = event.data;
      if (msg.kind === "ready") {
        this.started = true;
        return markReady();
      }
      if (msg.kind === "fatal") {
        if (this.started) return this.stop(msg.error);
        return markFailed(new Error(msg.error));
      }
      const waiter = this.pending.get(msg.id);
      if (!waiter) return;
      this.pending.delete(msg.id);
      if (msg.ok) waiter.resolve(msg.body);
      else waiter.reject(new Error(msg.error));
    };
    this.worker.onerror = (event) => {
      const reason = event.message || "The geometry engine stopped unexpectedly.";
      if (this.started) {
        // Said over the view with a way out (see EngineStatus), not left as an uncaught page error.
        event.preventDefault?.();
        return this.stop(reason);
      }
      const error = new Error(reason);
      markFailed(error);
      for (const w of this.pending.values()) w.reject(error);
      this.pending.clear();
    };
  }

  /** The engine stopped after it had started: fail what's waiting, refuse what comes, and say so once. */
  private stop(reason: string): void {
    if (this.stopped) return;
    this.stopped = reason;
    const error = new Error(STOPPED_CALL);
    for (const w of this.pending.values()) w.reject(error);
    this.pending.clear();
    this.queuedRebuild = null;
    this.onStopped?.(reason);
  }

  private send(request: KernelRequest): Promise<KernelResponseBody> {
    if (this.stopped) return Promise.reject(new Error(STOPPED_CALL));
    const id = this.nextId++;
    const message: ToWorker = { id, request };
    return new Promise<KernelResponseBody>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage(message);
    });
  }

  /** Ask for a rebuild; `onDone` fires only for the latest request that actually ran. */
  requestRebuild(
    studios: StudioInput[],
    variables: Record<string, number>,
    partNames: Record<string, string>,
    onDone: (result: RebuildResult | Error) => void,
  ): void {
    this.queuedRebuild = { studios, variables, partNames, onDone };
    if (!this.rebuildRunning) void this.drainRebuilds();
  }

  private async drainRebuilds(): Promise<void> {
    this.rebuildRunning = true;
    // Results skipped because a newer rebuild was waiting: each only holds the
    // Part Studios it rebuilt, so they're carried into the next one.
    let carried: RebuildResult | null = null;
    while (this.queuedRebuild) {
      const { studios, variables, partNames, onDone } = this.queuedRebuild;
      this.queuedRebuild = null;
      try {
        const fresh = (await this.send({ type: "rebuild", studios, variables, partNames })).result as RebuildResult;
        const result: RebuildResult = carried ? mergeRebuilds(carried, fresh) : fresh;
        carried = null;
        // Skip stale results if something newer is already waiting.
        if (!this.queuedRebuild) onDone(result);
        else carried = result;
      } catch (e) {
        if (!this.queuedRebuild) onDone(e instanceof Error ? e : new Error(String(e)));
      }
    }
    this.rebuildRunning = false;
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    waiters.forEach((w) => w());
  }

  /** Resolves once no rebuild is running or waiting, so checks and exports see the latest model. */
  whenIdle(): Promise<void> {
    if (!this.rebuildRunning && !this.queuedRebuild) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  check(quality: MeshQuality, partIds: string[] = []): Promise<CheckResult> {
    return this.send({ type: "check", quality, partIds }).then((body) => body.result as CheckResult);
  }

  exportStl(partIds: string[], quality: MeshQuality, instances?: InstanceInput[]): Promise<ExportResult> {
    return this.send({ type: "exportStl", partIds, quality, instances }).then((body) => body.result as ExportResult);
  }

  export3mf(partIds: string[], quality: MeshQuality, title: string, colours?: Record<string, string>, instances?: InstanceInput[], faces?: FilamentColours): Promise<ThreeMfResult> {
    return this.send({ type: "export3mf", partIds, quality, title, colours, instances, ...(faces ? { faces } : {}) }).then((body) => body.result as ThreeMfResult);
  }

  exportObj(partIds: string[], quality: MeshQuality, title: string, mtlName: string, colours?: Record<string, string>, finishes?: Record<string, string>, instances?: InstanceInput[], faces?: FilamentColours): Promise<ObjResult> {
    return this.send({ type: "exportObj", partIds, quality, title, mtlName, colours, finishes, instances, ...(faces ? { faces } : {}) }).then((body) => body.result as ObjResult);
  }

  exportGlb(partIds: string[], quality: MeshQuality, title: string, colours?: Record<string, string>, finishes?: Record<string, string>, instances?: InstanceInput[], faces?: FilamentColours): Promise<GlbResult> {
    return this.send({ type: "exportGlb", partIds, quality, title, colours, finishes, instances, ...(faces ? { faces } : {}) }).then((body) => body.result as GlbResult);
  }

  /** 3D-print check of parts, each with its own "down" onto the bed. */
  printCheck(parts: PrintCheckPart[], settings: PrintCheckSettings): Promise<PrintPartResult[]> {
    return this.send({ type: "printCheck", parts, settings }).then((body) => (body.type === "printCheck" ? body.result : []));
  }

  /** A 3MF ready for the slicer: parts turned onto the bed and laid out on it. */
  exportPrint3mf(parts: PrintCheckPart[], bed: [number, number], gap: number, quality: MeshQuality, title: string, colours?: Record<string, string>, faces?: FilamentColours): Promise<PrintExportResult> {
    return this.send({ type: "exportPrint3mf", parts, bed, gap, quality, title, colours, ...(faces ? { faces } : {}) }).then((body) => body.result as PrintExportResult);
  }

  /** Whole parts: their sizes, and the gap and overlap between two of them. */
  measureParts(partIds: string[], instances?: InstanceInput[]): Promise<Measurement> {
    return this.send({ type: "measureParts", partIds, instances }).then((body) => body.result as Measurement);
  }

  /** Mass properties of whole parts (exact: volume, surface area, centre of mass, box). */
  massProperties(partIds: string[], instances?: InstanceInput[]): Promise<import("../model/massProps").PartMassProps[]> {
    return this.send({ type: "massProperties", partIds, instances }).then((body) => (body.type === "massProperties" ? body.result : []));
  }

  /** A sheet metal part laid out flat, as a mesh to show in place of the folded one (null if it can't be). */
  unfold(partId: string): Promise<PartMesh | null> {
    return this.send({ type: "unfold", partId }).then((body) => (body.type === "unfold" ? body.result : null));
  }

  /** Export for laser: exact flat outlines of faces, parts or flat patterns (one answer per source, in order). */
  laserOutlines(sources: LaserSource[]): Promise<LaserOutline[]> {
    return this.send({ type: "laserOutlines", sources }).then((body) => (body.type === "laserOutlines" ? body.result : []));
  }

  /** Intersect: where a sketch's plane cuts a part (or one face of it), as edges to bring into the sketch. */
  intersect(partId: string, plane: SketchPlane, face?: FaceRef): Promise<{ edges: EdgeRef[] } | { error: string }> {
    return this.send({ type: "intersect", partId, plane, face }).then((body) => (body.type === "intersect" ? body.result : { error: "Something went wrong working out where the sketch cuts the part." }));
  }

  /** "Use" on a curved edge: the edge as seen in the sketch, with its exact shape (a spline or an ellipse) to copy in. */
  useEdge(partId: string, ref: EdgeRef, plane: SketchPlane): Promise<{ edge: RefEdge } | { error: string }> {
    return this.send({ type: "useEdge", partId, ref, plane }).then((body) => (body.type === "useEdge" ? body.result : { error: "Something went wrong reading that edge." }));
  }

  /** In an assembly: `instances` and, per pick, the copy it's on (`copies`, InstanceInput ids). */
  measure(picks: (TopoPick | import("../geometry/vertexRef").VertexPick)[], instances?: InstanceInput[], copies?: string[]): Promise<Measurement> {
    return this.send({ type: "measure", picks, instances, copies }).then((body) => body.result as Measurement);
  }

  /**
   * What a sketch can snap to besides its face's edges (other sketches, every
   * part's edges), worked out from the last build (nothing is rebuilt). With
   * `known` (the number of the list already held) and nothing changed, no list
   * comes back. Null when that sketch isn't built.
   */
  sketchCandidates(studioId: string, sketchId: string, known?: number): Promise<{ version: number; list?: RefEdge[] } | null> {
    return this.send({ type: "sketchCandidates", studioId, sketchId, known }).then((body) => (body.type === "sketchCandidates" ? body.result : null));
  }

  /** Which fillets / chamfers stop a Delete face working (see GeometryEngine.deleteFaceBlockers). */
  deleteFaceBlockers(features: Feature[], featureId: string, variables: Record<string, number>): Promise<DeleteFaceBlockers> {
    return this.send({ type: "deleteFaceBlockers", features, featureId, variables }).then((body) => body.result as DeleteFaceBlockers);
  }

  /** `tree`: an assembly's structure (sub-assemblies, shared part definitions) to keep in the file. */
  exportStep(partIds: string[], colours?: Record<string, string>, instances?: InstanceInput[], tree?: StepTree, faces?: FilamentColours): Promise<StepResult> {
    return this.send({ type: "exportStep", partIds, colours, instances, ...(tree ? { tree } : {}), ...(faces ? { faces } : {}) }).then((body) => body.result as StepResult);
  }

  /** Drawing views of parts (or an assembly's placed copies). */
  project(partIds: string[], instances: InstanceInput[] | undefined, views: ViewKind[], hidden: boolean, sections: SectionRequest[] = [], breakouts: BreakOutRequest[] = [], tangent = true): Promise<ViewProjection[]> {
    return this.send({ type: "project", partIds, instances, views, hidden, sections, breakouts, tangent }).then((body) => body.result as ViewProjection[]);
  }

  /** How pairs of assembly instances meet: overlapping, or (`withGaps`) within `tolerance` (mm) of each other. */
  /** The copies an assembly's own features cut, for the 3D view. */
  assemblyCuts(instances: InstanceInput[]): Promise<AssemblyCutsResult> {
    return this.send({ type: "assemblyCuts", instances }).then((body) => body.result as AssemblyCutsResult);
  }

  clashes(instances: InstanceInput[], tolerance = 0, withGaps = true, fitRange = 0, fitPairs?: [string, string][]): Promise<ContactMeasure[]> {
    return this.send({ type: "clashes", instances, tolerance, withGaps, ...(fitRange > 0 ? { fitRange } : {}), ...(fitPairs ? { fitPairs } : {}) }).then((body) => body.result as ContactMeasure[]);
  }

  terminate(): void {
    this.worker.terminate();
  }
}

/** An earlier rebuild's parts for Part Studios a later one didn't rebuild, plus the later one's. */
export function mergeRebuilds(earlier: RebuildResult, later: RebuildResult): RebuildResult {
  if (!later.rebuilt || !earlier.rebuilt) return later;
  const order = later.studioOrder ?? [];
  const keep = earlier.rebuilt.filter((id) => !later.rebuilt!.includes(id) && order.includes(id));
  return {
    ...later,
    rebuilt: [...later.rebuilt, ...keep],
    parts: [...later.parts, ...earlier.parts.filter((p) => keep.includes(p.studioId ?? "main"))],
  };
}

/**
 * For finding problems: `?noRebuildCache` in the page's address (or localStorage `juracad.noRebuildCache` = "1")
 * builds every Part Studio from scratch and meshes every part afresh (see engine.ts `incrementalOn`, `meshCacheOn`).
 */
function rebuildCacheOff(): boolean {
  try {
    return new URLSearchParams(globalThis.location?.search ?? "").has("noRebuildCache") || globalThis.localStorage?.getItem("juracad.noRebuildCache") === "1";
  } catch {
    return false;
  }
}
