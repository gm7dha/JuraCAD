/**
 * Mates in the 3D view (session only, never in the file): whether their icons are shown, the mate under the pointer
 * (its row or its icon) and the one picked, the face under the pointer while the mate dialog waits for its second pick
 * (Onshape's live preview), and Snap mode (drag a part by a face onto another part's face to fasten it there).
 */
import { create } from "zustand";

import { sameConnector } from "../assembly/mateView";
import type { MateConnector } from "../model/types";

export interface MateViewState {
  /** Mate icons drawn in the 3D view (Onshape's; on at first). */
  showMates: boolean;
  /** A mate's row or icon under the pointer: its parts and icon light up. */
  hoverMate: string | null;
  /** A mate picked by clicking its icon or row (Delete removes it, Esc lets it go). */
  pickedMate: string | null;
  /** While the mate dialog waits for its second pick: the face or edge under the pointer (the parts are shown mated to it). */
  hoverConnector: MateConnector | null;
  /** Snap mode: a part dragged by a face and let go on another part's face is fastened there. */
  snap: boolean;
  setShowMates: (on: boolean) => void;
  setHoverMate: (id: string | null) => void;
  pickMate: (id: string | null) => void;
  setHoverConnector: (c: MateConnector | null) => void;
  setSnap: (on: boolean) => void;
}

export const useMateView = create<MateViewState>((set, get) => ({
  showMates: true,
  hoverMate: null,
  pickedMate: null,
  hoverConnector: null,
  snap: false,
  setShowMates: (showMates) => set({ showMates, ...(showMates ? {} : { hoverMate: null }) }),
  setHoverMate: (hoverMate) => {
    if (get().hoverMate !== hoverMate) set({ hoverMate });
  },
  pickMate: (pickedMate) => {
    if (get().pickedMate !== pickedMate) set({ pickedMate });
  },
  // (The same face again — the pointer moving across it — changes nothing, so nothing is solved again.)
  setHoverConnector: (c) => {
    if (!sameConnector(get().hoverConnector, c)) set({ hoverConnector: c });
  },
  setSnap: (snap) => set({ snap }),
}));
