import { describe, expect, it, vi } from "vitest";
import { KernelClient } from "../src/kernel/client";
import { isEngineCrash, seemsStuck, SLOW_REBUILD_MS, STOPPED_CALL } from "../src/kernel/engineCrash";

/** A stand-in Worker the test can answer for, or kill. */
class FakeWorker {
  static last: FakeWorker | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  sent: unknown[] = [];
  terminated = false;
  constructor() {
    FakeWorker.last = this;
  }
  postMessage(m: unknown) {
    this.sent.push(m);
  }
  terminate() {
    this.terminated = true;
  }
  say(data: unknown) {
    this.onmessage?.({ data });
  }
  die(message: string) {
    this.onerror?.({ message });
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("the geometry engine stopping part-way", () => {
  it("says so once, fails what was waiting and refuses what comes", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const stops: string[] = [];
    const client = new KernelClient((r) => stops.push(r));
    const w = FakeWorker.last!;
    w.say({ kind: "ready" });
    await client.ready;
    const waiting = client.check("normal");
    let error: Error | null = null;
    waiting.catch((e: Error) => (error = e));
    w.die("Out of memory");
    await tick();
    expect(stops).toEqual(["Out of memory"]);
    expect(client.stopped).toBe("Out of memory");
    expect(error!.message).toBe(STOPPED_CALL);
    await expect(client.check("normal")).rejects.toThrow(STOPPED_CALL);
    w.die("again");
    expect(stops.length).toBe(1);
  });

  it("a crash reported from inside a request (fatal after ready) stops it too", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const stops: string[] = [];
    const client = new KernelClient((r) => stops.push(r));
    const w = FakeWorker.last!;
    w.say({ kind: "ready" });
    await client.ready;
    const results: unknown[] = [];
    client.requestRebuild([], {}, {}, (r) => results.push(r));
    w.say({ kind: "fatal", error: "memory access out of bounds" });
    await tick();
    expect(stops).toEqual(["memory access out of bounds"]);
    expect(results.length).toBe(1);
    expect(results[0]).toBeInstanceOf(Error);
  });

  it("while loading, a failure is still 'couldn't start' (ready rejects, no stop)", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const stops: string[] = [];
    const client = new KernelClient((r) => stops.push(r));
    FakeWorker.last!.say({ kind: "fatal", error: "no wasm" });
    await expect(client.ready).rejects.toThrow("no wasm");
    expect(stops).toEqual([]);
  });

  it("tells crashes from ordinary refusals", () => {
    expect(isEngineCrash(new Error("memory access out of bounds"))).toBe(true);
    expect(isEngineCrash(new RangeError("Array buffer allocation failed"))).toBe(true);
    expect(isEngineCrash(new Error("Aborted(OOM)"))).toBe(true);
    const Runtime = (globalThis as unknown as { WebAssembly: { RuntimeError: new (m: string) => Error } }).WebAssembly.RuntimeError;
    expect(isEngineCrash(new Runtime("unreachable"))).toBe(true);
    expect(isEngineCrash(new Error("Pick a flat face"))).toBe(false);
    expect(isEngineCrash("The fillet is too big for this edge.")).toBe(false);
    expect(isEngineCrash(undefined)).toBe(false);
  });

  it("offers a restart only after a long rebuild", () => {
    expect(seemsStuck(null, 1e9)).toBe(false);
    expect(seemsStuck(0, SLOW_REBUILD_MS - 1)).toBe(false);
    expect(seemsStuck(0, SLOW_REBUILD_MS)).toBe(true);
  });
});
