import { useEffect, useRef, useState } from "react";
import RulesEditor from "./RulesEditor.jsx";

const EMPTY_STATE = {
  folder: "",
  ai: true,
  hasKey: false,
  aiActive: false,
  watching: false,
  busy: false,
  autoWatch: false,
  startup: false,
  canStartup: true,
};

function lineType(text) {
  if (text.startsWith("Moved") || text.startsWith("Restored")) return "ok";
  if (text.startsWith("[DRY RUN]")) return "dry";
  if (/fail|could not|error|skipped/i.test(text)) return "err";
  return "info";
}

export default function App() {
  const [state, setState] = useState(EMPTY_STATE);
  const [logs, setLogs] = useState([]);
  const [dry, setDry] = useState(true); // safe by default
  const [keyInput, setKeyInput] = useState("");
  const [notice, setNotice] = useState("");
  const logRef = useRef(null);

  useEffect(() => {
    window.api.getState().then(setState);
    const offState = window.api.onState(setState);
    const offLog = window.api.onLog((entry) => setLogs((prev) => [...prev.slice(-499), entry]));
    return () => {
      offState();
      offLog();
    };
  }, []);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs]);

  const busy = state.busy;
  const movedCount = logs.filter((l) => l.text.startsWith("Moved")).length;
  const pill = busy ? ["busy", "Working…"] : state.watching ? ["watch", "Watching"] : ["idle", "Idle"];

  const run = (mode, dryFlag = false) => window.api.run(mode, dryFlag);

  const undo = () => {
    if (window.confirm("Move back every file recorded in the undo log?")) run("undo");
  };

  const saveKey = async () => {
    const result = await window.api.saveKey(keyInput);
    if (result?.error) {
      setNotice(result.error);
    } else {
      setKeyInput("");
      setNotice("");
    }
  };

  const keyStatus = state.hasKey
    ? state.aiActive
      ? "API key found - AI is active"
      : "API key found - AI is switched off"
    : "No API key - AI needs one";

  return (
    <div className="app">
      <header>
        <div>
          <h1>File Organizer</h1>
          <p className="sub">Sorts your files into folders automatically</p>
        </div>
        <span className={`pill ${pill[0]}`}>{pill[1]}</span>
      </header>

      <section className="card">
        <h2>Folder</h2>
        <div className="row">
          <code className="path" title={state.folder}>{state.folder || "…"}</code>
          <button onClick={() => window.api.chooseFolder()} disabled={busy}>Choose…</button>
          <button className="ghost" onClick={() => window.api.openFolder()}>Open</button>
        </div>
      </section>

      <section className="card">
        <h2>Actions</h2>
        <label className="check">
          <input type="checkbox" checked={dry} onChange={(e) => setDry(e.target.checked)} />
          <span>Preview only (dry run) - nothing is moved</span>
        </label>
        <div className="row wrap">
          <button className="primary" onClick={() => run("once", dry)} disabled={busy}>
            {dry ? "Preview organize" : "Organize now"}
          </button>
          <button onClick={() => run("reorganize", dry)} disabled={busy}>
            {dry ? "Preview re-sort" : "Re-sort Documents & Images"}
          </button>
          <button className="danger" onClick={undo} disabled={busy || state.watching}>Undo moves</button>
        </div>
        <div className="row wrap watchrow">
          {state.watching ? (
            <button onClick={() => window.api.stopWatch()}>Stop auto-watch</button>
          ) : (
            <button className="accent" onClick={() => window.api.startWatch()} disabled={busy}>
              Start auto-watch
            </button>
          )}
          <span className="hint">
            Auto-watch moves new files for real, as soon as they finish downloading.
          </span>
        </div>
      </section>

      <section className="card">
        <h2>Background</h2>
        <label className="switch">
          <input
            type="checkbox"
            checked={state.autoWatch}
            onChange={(e) => window.api.setBackground({ autoWatch: e.target.checked })}
          />
          <span className="track" />
          <span>Start auto-watch automatically when the app opens</span>
        </label>
        <label className="switch stack">
          <input
            type="checkbox"
            checked={state.startup}
            disabled={!state.canStartup}
            onChange={(e) =>
              window.api.setBackground(e.target.checked ? { startup: true, autoWatch: true } : { startup: false })
            }
          />
          <span className="track" />
          <span>Launch with Windows (starts hidden in the system tray)</span>
        </label>
        <p className="hint">
          Closing this window keeps the organizer running in the system tray. Right-click the tray icon to quit.
        </p>
        {!state.canStartup && (
          <p className="hint warn">Launch with Windows works when you run npm start, not npm run dev.</p>
        )}
      </section>

      <RulesEditor />

      <section className="card">
        <h2>AI classification (Groq)</h2>
        <label className="switch">
          <input type="checkbox" checked={state.ai} onChange={(e) => window.api.setAi(e.target.checked)} />
          <span className="track" />
          <span>Sort documents into Resumes, Certificates, Study_Notes…</span>
        </label>
        <p className={`hint ${state.hasKey ? "good" : "warn"}`}>{keyStatus}</p>
        <div className="row">
          <input
            type="password"
            placeholder="Paste Groq API key (gsk_…)"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            autoComplete="off"
          />
          <button onClick={saveKey} disabled={!keyInput.trim()}>Save key</button>
          <button className="ghost" onClick={() => window.api.clearKey()} disabled={!state.hasKey}>Remove</button>
        </div>
        {notice && <p className="hint warn">{notice}</p>}
        <p className="hint">Only file names are sent to the AI. Files with names like aadhar or marksheet go to Personal and are never sent.</p>
      </section>

      <section className="card log">
        <div className="loghead">
          <h2>Activity <span className="count">{movedCount} moved this session</span></h2>
          <button className="ghost small" onClick={() => setLogs([])}>Clear</button>
        </div>
        <div className="logbox" ref={logRef}>
          {logs.length === 0 && <p className="empty">Nothing yet. Run a preview to see what would happen.</p>}
          {logs.map((l, i) => (
            <div key={i} className={`line ${lineType(l.text)}`}>
              <span className="time">{l.time}</span>
              <span className="text">{l.text}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
