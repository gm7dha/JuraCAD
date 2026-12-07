/**
 * The Save window for browsers without one of their own (Safari, Firefox): asks what to call the file before it's
 * downloaded, so saving never quietly makes "Design (1).juracad", "Design (2).juracad"… Chrome and Edge show their own
 * Save window instead (fileActions.ts). `askFileName` opens it and gives the name typed, or null if it was closed.
 */
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";

import { withExtension } from "./download";
import { Modal } from "./Modal";

interface Ask {
  suggested: string;
  extension: string;
  answer: (name: string | null) => void;
}

const useAsk = create<{ ask: Ask | null }>(() => ({ ask: null }));

/** Ask for a file name (the extension is added if it's left off). */
export function askFileName(suggested: string, extension: string): Promise<string | null> {
  return new Promise((resolve) => {
    useAsk.getState().ask?.answer(null);
    useAsk.setState({
      ask: {
        suggested,
        extension,
        answer: (name) => {
          useAsk.setState({ ask: null });
          resolve(name);
        },
      },
    });
  });
}

export function SaveNameDialog() {
  const ask = useAsk((s) => s.ask);
  const [name, setName] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!ask) return;
    const base = ask.suggested.toLowerCase().endsWith(ask.extension.toLowerCase()) ? ask.suggested.slice(0, -ask.extension.length) : ask.suggested;
    setName(base);
    // The name chosen, ready to type over.
    setTimeout(() => input.current?.select(), 0);
  }, [ask]);
  if (!ask) return null;
  const file = withExtension(name, ask.extension);
  const save = () => file && ask.answer(file);
  return (
    <Modal
      title="Save"
      onClose={() => ask.answer(null)}
      width={440}
      footer={
        <>
          <button type="button" className="text-button" onClick={() => ask.answer(null)}>
            Cancel
          </button>
          <button type="button" className="primary-button" disabled={!file} onClick={save}>
            Save
          </button>
        </>
      }
    >
      <label className="save-name">
        <span className="field-label">File name</span>
        <span className="save-name-row">
          <input ref={input} type="text" value={name} aria-label="File name" spellCheck={false} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
          <span>{ask.extension}</span>
        </span>
      </label>
      <p className="dialog-hint">This browser saves into your Downloads folder. In Chrome or Edge you can choose the folder, and save over the file you had.</p>
    </Modal>
  );
}
