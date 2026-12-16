/**
 * Background worker: loads the OpenCascade engine once, then answers
 * rebuild / check / export requests from the main thread one at a time.
 */
import opencascade from "replicad-opencascadejs";
import opencascadeWasm from "replicad-opencascadejs/wasm?url";
import { setOC } from "replicad";

import { describeError, GeometryEngine } from "./engine";
import { isEngineCrash } from "./engineCrash";
import { NO_REBUILD_CACHE, type FromWorker, type KernelResponseBody, type ToWorker } from "./protocol";
import { printCheckTransfers, uniqueTransfers } from "./transfers";

const ctx = self as unknown as {
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
};

const engine = new GeometryEngine();
// The 3D print panel's check reuses the meshes the view is shown with.
engine.keepDisplayMeshes = true;


const ready = (async () => {
  const OC = await opencascade({ locateFile: () => opencascadeWasm });
  setOC(OC);
})();

ready.then(
  () => ctx.postMessage({ kind: "ready" }),
  (e) => ctx.postMessage({ kind: "fatal", error: describeError(e, "The geometry engine failed to load.") }),
);

// Handle requests strictly in order.
let queue: Promise<void> = ready.catch(() => undefined);

ctx.onmessage = (event) => {
  // Asked to keep nothing between rebuilds (for finding problems: see client.ts `rebuildCacheOff`).
  if ((event.data as unknown as typeof NO_REBUILD_CACHE).noRebuildCache === true) {
    engine.incrementalOn = false;
    engine.meshCacheOn = false;
    return;
  }
  const { id, request } = event.data;
  queue = queue.then(async () => {
    try {
      await ready;
      let body: KernelResponseBody;
      const transfer: Transferable[] = [];
      switch (request.type) {
        case "rebuild": {
          const result = engine.rebuildStudios(request.studios, request.variables, request.partNames);
          for (const p of result.parts) {
            transfer.push(p.vertices.buffer, p.normals.buffer, p.triangles.buffer, p.lines.buffer);
          }
          body = { type: "rebuild", result };
          break;
        }
        case "check":
          body = { type: "check", result: engine.check(request.quality, request.partIds) };
          break;
        case "exportStl": {
          const result = engine.exportStl(request.partIds, request.quality, request.instances);
          transfer.push(result.stl);
          body = { type: "exportStl", result };
          break;
        }
        case "export3mf": {
          const result = engine.export3mf(request.partIds, request.quality, request.title, request.colours, request.instances, request.faces);
          transfer.push(result.data);
          body = { type: "export3mf", result };
          break;
        }
        case "exportObj":
          body = { type: "exportObj", result: engine.exportObj(request.partIds, request.quality, request.title, request.mtlName, request.colours, request.finishes, request.instances, request.faces) };
          break;
        case "exportGlb": {
          const result = engine.exportGlb(request.partIds, request.quality, request.title, request.colours, request.finishes, request.instances, request.faces);
          transfer.push(result.data);
          body = { type: "exportGlb", result };
          break;
        }
        case "printCheck": {
          const result = engine.printCheck(request.parts, request.settings);
          transfer.push(...printCheckTransfers(result));
          body = { type: "printCheck", result };
          break;
        }
        case "exportPrint3mf": {
          const result = engine.exportPrint3mf(request.parts, request.bed, request.gap, request.quality, request.title, request.colours, request.faces);
          transfer.push(result.data);
          body = { type: "exportPrint3mf", result };
          break;
        }
        case "project":
          body = { type: "project", result: engine.project(request.partIds, request.instances, request.views, request.hidden, request.sections, request.breakouts, request.tangent !== false) };
          break;
        case "clashes":
          body = { type: "clashes", result: engine.clashes(request.instances, request.tolerance ?? 0, request.withGaps !== false, request.fitRange ?? 0, request.fitPairs) };
          break;
        case "assemblyCuts": {
          const result = engine.assemblyCuts(request.instances);
          for (const m of result.meshes) transfer.push(m.vertices.buffer, m.normals.buffer, m.triangles.buffer, m.lines.buffer);
          body = { type: "assemblyCuts", result };
          break;
        }
        case "sketchCandidates":
          body = { type: "sketchCandidates", result: engine.sketchCandidatesSince(request.studioId, request.sketchId, request.known) };
          break;
        case "deleteFaceBlockers":
          body = { type: "deleteFaceBlockers", result: engine.deleteFaceBlockers(request.features, request.featureId, request.variables) };
          break;
        case "unfold": {
          const result = engine.unfold(request.partId);
          if (result) transfer.push(result.vertices.buffer, result.normals.buffer, result.triangles.buffer, result.lines.buffer);
          body = { type: "unfold", result };
          break;
        }
        case "laserOutlines":
          body = { type: "laserOutlines", result: engine.laserOutlines(request.sources) };
          break;
        case "intersect":
          body = { type: "intersect", result: engine.intersect(request.partId, request.plane, request.face) };
          break;
        case "useEdge":
          body = { type: "useEdge", result: engine.useEdge(request.partId, request.ref, request.plane) };
          break;
        case "measureParts":
          body = { type: "measure", result: engine.measureParts(request.partIds, request.instances) };
          break;
        case "massProperties":
          body = { type: "massProperties", result: engine.massProperties(request.partIds, request.instances) };
          break;
        case "measure":
          body = { type: "measure", result: engine.measure(request.picks, request.instances, request.copies) };
          break;
        case "exportStep": {
          const result = await engine.exportStep(request.partIds, request.colours, request.instances, request.tree, request.faces);
          transfer.push(result.step);
          body = { type: "exportStep", result };
          break;
        }
      }
      ctx.postMessage({ kind: "response", id, ok: true, body }, uniqueTransfers(transfer));
    } catch (e) {
      ctx.postMessage({ kind: "response", id, ok: false, error: describeError(e, "Something went wrong in the geometry engine.") });
      // OpenCascade itself crashed (its memory can't be trusted now): say so, so the app offers a restart.
      if (isEngineCrash(e)) ctx.postMessage({ kind: "fatal", error: describeError(e, "The geometry engine crashed.") });
    }
  });
};
