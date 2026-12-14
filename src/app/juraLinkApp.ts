/**
 * JuraCAD's end of the link with JuraCUT (src/link/juraLink.ts): started once by App; designs JuraCUT sends (DXF) become
 * a new sketch (`store.addLinkedSketch`); `sendToJuraCUT` hands the Laser panel's outlines (SVG, layers as colours) to
 * JuraCUT, which puts them on its bed.
 */
import { useStore } from "../model/store";
import { APP_LABEL, LINK_CHANNEL, LinkEnd, puzzleBaseText, readDepthBands, siblingUrl, type ChannelLike, type Parcel, type PuzzleBaseInfo, type Received } from "../link/juraLink";
import { openLochModel } from "./lochModelState";

let link: LinkEnd | null = null;
let opened: string | null | undefined;

/** The parcel this tab was opened for (`?link=`), read once and then taken out of the address (React may start twice). */
function openedFor(): string | null {
  if (opened !== undefined) return opened;
  const url = new URL(window.location.href);
  opened = url.searchParams.get("link");
  if (opened) {
    url.searchParams.delete("link");
    window.history.replaceState(null, "", url.toString());
  }
  return opened;
}

function randomId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function receiveParcel(p: Parcel): Received {
  // A loch's depths from JuraCUT's Loch depths: the Loch depth model window opens with them.
  if (p.kind === "depth-bands") {
    const loch = readDepthBands(p.content);
    if (!loch) return { ok: false, message: "JuraCAD couldn't read the loch's depths." };
    openLochModel(loch);
    return { ok: true, message: `JuraCAD's Loch depth model is open with ${loch.name}'s ${loch.bands.length} ${loch.bands.length === 1 ? "depth" : "depths"}.` };
  }
  if (p.kind !== "dxf") return { ok: false, message: `JuraCAD takes designs from ${APP_LABEL[p.from]} as DXF.` };
  return useStore.getState().addLinkedSketch(p.name, p.content);
}

/** The site's BroadcastChannel, in the shape the link uses. */
function browserChannel(): ChannelLike {
  const bc = new BroadcastChannel(LINK_CHANNEL);
  const channel: ChannelLike = {
    onmessage: null,
    postMessage: (m) => bc.postMessage(m),
    close: () => bc.close(),
  };
  bc.onmessage = (e: MessageEvent) => channel.onmessage?.({ data: e.data });
  return channel;
}

/** Open the link (once). Does nothing where the browser has no BroadcastChannel. */
export function startLink(): () => void {
  if (link || typeof BroadcastChannel === "undefined") return () => undefined;
  const waitingFor = openedFor();
  link = new LinkEnd({
    app: "juracad",
    waitingFor,
    receive: receiveParcel,
    env: {
      channel: browserChannel(),
      now: () => Date.now(),
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (t) => window.clearTimeout(t as number),
      openTab: (to, id) => window.open(siblingUrl(import.meta.env.BASE_URL, window.location.origin, to, id), "_blank"),
      newId: randomId,
    },
  });
  const shown = () => document.visibilityState === "visible" && link?.wake();
  const bye = () => link?.close();
  document.addEventListener("visibilitychange", shown);
  window.addEventListener("pagehide", bye);
  return () => {
    document.removeEventListener("visibilitychange", shown);
    window.removeEventListener("pagehide", bye);
    link?.close();
    link = null;
  };
}

/** Send outlines (SVG text) to JuraCUT: into a tab of it that's open, or a new one. Call straight from the click. */
export async function sendToJuraCUT(name: string, svg: string): Promise<void> {
  const s = useStore.getState();
  if (!link) {
    s.showToast("This browser can't pass designs between JuraCAD and JuraCUT. Save the SVG and import it into JuraCUT instead.", "error");
    return;
  }
  const r = await link.send("juracut", name, "svg", svg);
  useStore.getState().showToast(r.ok ? `Sent to JuraCUT. ${r.message}` : r.message, r.ok ? "success" : "error");
}

/** Ask JuraCUT for a base board for a printed puzzle (its "Base for a printed puzzle", filled in). Call straight from the click. */
export async function sendPuzzleBase(b: PuzzleBaseInfo): Promise<void> {
  const s = useStore.getState();
  if (!link) {
    s.showToast(`This browser can't pass designs between JuraCAD and JuraCUT. In JuraCUT, open the Library's "Base for a printed puzzle" and type ${Math.round(b.width * 10) / 10} × ${Math.round(b.height * 10) / 10} mm.`, "error");
    return;
  }
  const r = await link.send("juracut", b.name || "Puzzle base", "puzzle-base", puzzleBaseText(b));
  useStore.getState().showToast(r.ok ? `Sent to JuraCUT. ${r.message}` : r.message, r.ok ? "success" : "error");
}
