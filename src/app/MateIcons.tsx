/**
 * Mates shown in the 3D view (Onshape's): each mate a small icon of its kind at its connector, kept on top of the parts.
 * Hovering one (or its row in the Mates list) lights up the parts it joins; a click picks it, a double-click opens it.
 * "Show mates" in the toolbar turns them off (session only).
 */
import { useEffect, useMemo, useRef } from "react";

import { mateIconPlaces, spreadIcons, type MateIconPlace } from "../assembly/mateView";
import { MATE_TYPES } from "../assembly/mates";
import { activeAssembly, useStore } from "../model/store";
import { viewportApi } from "../viewport/Viewport";
import { useAsmFeatures } from "./assemblyFeatureState";
import { MATE_ICONS } from "./AssemblyUI";
import { useSolvedAssembly } from "./assemblySolve";
import { useMateView } from "./mateViewState";

/** How big an icon is on screen (px), and so how near two may come before they're put side by side. */
const ICON_PX = 22;
const NO_ICONS: MateIconPlace[] = [];

export function MateIcons() {
  const { assembly, solved } = useSolvedAssembly();
  const parts = useStore((s) => s.parts);
  const assemblies = useStore((s) => s.history.present.assemblies);
  const cuts = useAsmFeatures((s) => s.solverCuts?.cuts);
  const show = useMateView((s) => s.showMates);
  const hover = useMateView((s) => s.hoverMate);
  const picked = useMateView((s) => s.pickedMate);
  const editing = useStore((s) => (s.mateDraft?.mode === "edit" ? s.mateDraft.mate.id : null));
  // Exploded, the parts aren't where their mates put them: no icons then.
  const exploded = useStore((s) => s.explodePreview !== null || activeAssembly(s)?.explode !== undefined);
  const hidden = useStore((s) => s.hiddenInstances);
  const icons = useMemo(() => {
    if (!assembly || !solved || !show || exploded) return NO_ICONS;
    const gone = new Set(hidden);
    // (A mate between parts that are both hidden isn't shown either.)
    return mateIconPlaces(assembly, parts, solved.placements, assemblies, cuts).filter((m) => !m.keys.length || m.keys.some((k) => !gone.has(k) && !gone.has(k.split("/")[0])));
  }, [assembly, solved, show, exploded, parts, assemblies, cuts, hidden]);

  const placed = useRef<MateIconPlace[]>(NO_ICONS);
  placed.current = icons;
  const elements = useRef(new Map<string, HTMLButtonElement>());

  // Placed every frame drawn (the camera may be moving); icons on top of each other on screen go side by side.
  useEffect(() => {
    let off: (() => void) | undefined;
    let raf = 0;
    const attach = () => {
      const manager = viewportApi.current;
      if (!manager) {
        raf = requestAnimationFrame(attach);
        return;
      }
      off = manager.addFrameListener(() => {
        const list = placed.current;
        const at = list.map((m) => manager.worldToScreen(m.at));
        const shown = at.map((p) => p ?? { x: -1e4, y: -1e4 });
        const shift = spreadIcons(shown, ICON_PX + 2);
        list.forEach((m, i) => {
          const el = elements.current.get(m.id);
          if (!el) return;
          const p = at[i];
          el.style.display = p ? "" : "none";
          if (p) el.style.transform = `translate(${Math.round(p.x + shift[i].dx)}px, ${Math.round(p.y + shift[i].dy)}px) translate(-50%, -50%)`;
        });
      });
    };
    attach();
    return () => {
      cancelAnimationFrame(raf);
      off?.();
    };
  }, []);
  // New icons are placed by the next frame drawn.
  useEffect(() => {
    viewportApi.current?.requestRender();
  }, [icons]);

  if (!icons.length) return null;
  const view = useMateView.getState();
  return (
    <div className="mate-icons" aria-label="Mates in the view">
      {icons.map((m) => {
        const Icon = MATE_ICONS[m.type];
        const lit = m.id === hover || m.id === picked || m.id === editing;
        return (
          <button
            key={m.id}
            type="button"
            ref={(el) => {
              if (el) elements.current.set(m.id, el);
              else elements.current.delete(m.id);
            }}
            className={`mate-icon${lit ? " lit" : ""}${m.inactive ? " inactive" : ""}`}
            data-mate={m.id}
            aria-label={`${m.name} (${MATE_TYPES[m.type].label})`}
            title={`${m.name} — ${MATE_TYPES[m.type].label}. Click to pick it, double-click to change it.`}
            onPointerEnter={() => view.setHoverMate(m.id)}
            onPointerLeave={() => useMateView.getState().setHoverMate(null)}
            onClick={(e) => {
              e.stopPropagation();
              const v = useMateView.getState();
              v.pickMate(v.pickedMate === m.id ? null : m.id);
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              useStore.getState().editMate(m.id);
            }}
          >
            <Icon size={14} />
          </button>
        );
      })}
    </div>
  );
}
