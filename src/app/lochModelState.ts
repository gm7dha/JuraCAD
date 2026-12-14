/** The loch JuraCUT's Loch depths sent (src/link/juraLink.ts "depth-bands"): set when a parcel comes in, which opens the
 * Loch depth model window; cleared when it closes. Session only — the model is saved as a 3MF, never into the design. */
import { create } from "zustand";

import type { DepthBandsInfo } from "../link/juraLink";

export const useLochModel = create<{ loch: DepthBandsInfo | null }>(() => ({ loch: null }));

export const openLochModel = (loch: DepthBandsInfo | null) => useLochModel.setState({ loch });
