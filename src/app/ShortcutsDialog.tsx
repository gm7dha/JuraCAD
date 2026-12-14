import { useState } from "react";

import { useStore } from "../model/store";
import { Modal } from "./Modal";
import { detectPlatform, type Platform } from "./platform";
import { shortcutSections } from "./shortcutTables";

/** Every keyboard shortcut on one sheet (press ? — Onshape's Shift+?), in two columns. */
export function ShortcutsDialog() {
  const openDialog = useStore((s) => s.openDialog);
  const [platform, setPlatform] = useState<Platform>(() => detectPlatform());
  const sections = shortcutSections(platform);
  return (
    <Modal title="Keyboard shortcuts" onClose={() => openDialog(null)} width={760}>
      <div className="platform-row">
        <span className="muted small">Shown for</span>
        <div className="segmented two" role="radiogroup" aria-label="Keyboard type">
          {(["windows", "mac"] as const).map((p) => (
            <button type="button" key={p} role="radio" aria-checked={platform === p} className={platform === p ? "selected" : ""} onClick={() => setPlatform(p)}>
              {p === "mac" ? "Mac" : "Windows"}
            </button>
          ))}
        </div>
        <button type="button" className="text-button small-text" onClick={() => openDialog("help")}>
          Mouse and more help…
        </button>
      </div>
      <div className="shortcut-sheet">
        {sections.map((s) => (
          <section key={s.title} className="shortcut-section">
            <h3 className="help-heading">{s.title}</h3>
            <table className="shortcut-table">
              <tbody>
                {s.rows.map(([keys, what]) => (
                  <tr key={keys}>
                    <td>
                      <kbd>{keys}</kbd>
                    </td>
                    <td>{what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </Modal>
  );
}
