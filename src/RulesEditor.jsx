import { useEffect, useState } from "react";

export default function RulesEditor() {
  const [rules, setRules] = useState([]);
  const [drafts, setDrafts] = useState({}); // keyword text typed per rule
  const [newFolder, setNewFolder] = useState("");
  const [newWords, setNewWords] = useState("");
  const [testName, setTestName] = useState("");
  const [testResult, setTestResult] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    window.api.getRules().then(setRules);
  }, []);

  const splitWords = (text) => text.split(",").map((w) => w.trim()).filter(Boolean);

  /** Send the new list to the main process; it cleans it and sends back the saved version */
  const save = async (next) => {
    const res = await window.api.setRules(next);
    setRules(res.rules);
    if (testName.trim()) window.api.testRule(testName).then(setTestResult);
  };

  const addKeywords = (i) => {
    const words = splitWords(drafts[i] || "");
    if (!words.length) return;
    const next = rules.map((r, idx) => (idx === i ? { ...r, keywords: [...r.keywords, ...words] } : r));
    setDrafts({ ...drafts, [i]: "" });
    save(next);
  };

  const removeKeyword = (i, kw) => {
    save(rules.map((r, idx) => (idx === i ? { ...r, keywords: r.keywords.filter((k) => k !== kw) } : r)));
  };

  const removeRule = (i) => {
    if (window.confirm(`Delete the rule for "${rules[i].folder}"?`)) save(rules.filter((_, idx) => idx !== i));
  };

  const moveUp = (i) => {
    const next = [...rules];
    [next[i - 1], next[i]] = [next[i], next[i - 1]];
    save(next);
  };

  const addRule = async () => {
    const words = splitWords(newWords);
    if (!newFolder.trim()) return setError("Give the folder a name.");
    if (!words.length) return setError("Add at least one keyword.");
    setError("");
    await save([...rules, { folder: newFolder, keywords: words }]);
    setNewFolder("");
    setNewWords("");
  };

  const reset = async () => {
    if (!window.confirm("Replace all rules with the built-in defaults?")) return;
    const res = await window.api.resetRules();
    setRules(res.rules);
    setError("");
  };

  const runTest = (value) => {
    setTestName(value);
    if (!value.trim()) return setTestResult(null);
    window.api.testRule(value).then(setTestResult);
  };

  return (
    <section className="card">
      <h2>Name rules</h2>
      <p className="hint first">
        If a file name contains one of these words, it goes to that folder. Rules are checked first (top to bottom),
        before file type and AI, and files that match a rule are never sent to the AI.
      </p>

      {rules.length === 0 && <p className="hint">No rules. Add one below.</p>}

      {rules.map((rule, i) => (
        <div className="rule" key={rule.folder}>
          <div className="rulehead">
            <span className="folder">{rule.folder}</span>
            <span className="actions">
              {i > 0 && (
                <button className="ghost small" onClick={() => moveUp(i)} title="Check this rule earlier">Move up</button>
              )}
              <button className="ghost small" onClick={() => removeRule(i)}>Delete</button>
            </span>
          </div>
          <div className="chips">
            {rule.keywords.map((kw) => (
              <span className="chip" key={kw}>
                {kw}
                <button onClick={() => removeKeyword(i, kw)} title="Remove keyword">×</button>
              </span>
            ))}
            {rule.keywords.length === 0 && <span className="hint nomargin">No keywords yet</span>}
          </div>
          <div className="row">
            <input
              type="text"
              placeholder="Add keyword(s), separated by commas"
              value={drafts[i] || ""}
              onChange={(e) => setDrafts({ ...drafts, [i]: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && addKeywords(i)}
            />
            <button onClick={() => addKeywords(i)} disabled={!(drafts[i] || "").trim()}>Add</button>
          </div>
        </div>
      ))}

      <div className="addrule">
        <input
          type="text"
          className="folderinput"
          placeholder="New folder (e.g. Finance)"
          value={newFolder}
          onChange={(e) => setNewFolder(e.target.value)}
        />
        <input
          type="text"
          placeholder="Keywords: invoice, bill, receipt"
          value={newWords}
          onChange={(e) => setNewWords(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && addRule()}
        />
        <button onClick={addRule}>Add rule</button>
      </div>
      {error && <p className="hint warn">{error}</p>}

      <div className="testbox">
        <input
          type="text"
          placeholder="Test a file name, e.g. Invoice_March.pdf"
          value={testName}
          onChange={(e) => runTest(e.target.value)}
        />
        {testResult && (
          <p className="result">
            {testResult.byRule
              ? `Matches a rule → ${testResult.folder}/`
              : testResult.needsAI
              ? "No rule matches → Documents/ (the AI picks the sub-folder)"
              : `No rule matches → ${testResult.folder}/ (by file type)`}
          </p>
        )}
      </div>

      <div className="row wrap">
        <button className="ghost small" onClick={reset}>Reset to defaults</button>
        <span className="hint nomargin">
          Rules apply to new files right away. To apply them to files already sorted, run "Re-sort".
        </span>
      </div>
    </section>
  );
}
