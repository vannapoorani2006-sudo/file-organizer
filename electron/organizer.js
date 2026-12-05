/**
 * File Organizer (Node.js) - with Personal rules + Groq AI classification
 * ------------------------------------------------------------------------
 * Usage:
 *   node organizer.js dry                  preview (nothing moves)
 *   node organizer.js once                 organize the folder one time
 *   node organizer.js watch                keep running, organize new files
 *   node organizer.js undo                 move everything back
 *   node organizer.js reorganize [--dry]   re-sort files already inside Documents/ and Images/
 *
 * Options:
 *   --no-ai                                turn AI off (extension + name rules only)
 *   Optional folder as 2nd argument:  node organizer.js once "C:\Users\You\Desktop"
 *
 * AI needs an environment variable:  GROQ_API_KEY   (optional: GROQ_MODEL)
 */

const fs = require("fs/promises");
const path = require("path");
const os = require("os");

// ---------- SETTINGS ----------
const DEFAULT_SOURCE = path.join(os.homedir(), "Downloads");
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-20b";
const AI_BATCH_SIZE = 40;

// 1) NAME RULES - checked first. If the file name contains one of these words,
//    it goes to that folder and is NEVER sent to the AI.
const NAME_RULES = [
  {
    folder: "Personal",
    keywords: [
      "aadhar", "aadhaar", "eaadhaar", "marksheet", "mark sheet", "id card", "idcard",
      "hall ticket", "halltick", "passport", "voter id", "pan card",
      "ration card", "birth certificate", "community certificate",
    ],
  },
];

// 2) EXTENSION CATEGORIES
const CATEGORIES = {
  Images: [".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".bmp", ".avif"],
  Documents: [".pdf", ".docx", ".doc", ".txt", ".pptx", ".ppt", ".ppsx", ".xlsx", ".xls", ".csv", ".odt", ".mht"],
  Videos: [".mp4", ".mkv", ".mov", ".avi", ".webm"],
  Audio: [".mp3", ".wav", ".m4a", ".flac", ".ogg"],
  Code: [
    ".py", ".js", ".ts", ".jsx", ".html", ".htm", ".css", ".java", ".c", ".cpp",
    ".json", ".ipynb", ".sql", ".tf", ".sh", ".bat", ".ino", ".md",
  ],
  Archives: [".zip", ".rar", ".7z", ".tar", ".gz"],
  Installers: [".exe", ".msi", ".apk"],
  Private_Keys: [".pem", ".ppk", ".env"],
};

// 3) DOCUMENT SUB-FOLDERS
// Slides and sheets are decided by extension (no AI needed, saves API calls)
const DOC_EXT_FOLDERS = {
  ".pptx": "Presentations", ".ppt": "Presentations", ".ppsx": "Presentations",
  ".xlsx": "Spreadsheets", ".xls": "Spreadsheets", ".csv": "Spreadsheets",
};
// Only these go to the AI
const AI_EXTENSIONS = new Set([".pdf", ".docx", ".doc", ".txt", ".odt", ".mht"]);
// The AI may ONLY choose from this list (so it can't invent random folders)
const AI_FOLDERS = {
  Resumes: "resume / CV files",
  Certificates: "course, NPTEL, internship, participation certificates",
  Project_Reports: "project reports, internship reports, chapters, seminar or mini-project documents",
  Study_Notes: "lecture notes, unit notes, textbooks, syllabus, exam Q&A, study material",
  Research_Papers: "IEEE / journal / conference papers, base papers",
  Question_Papers: "university or previous-year question papers",
  Assignments: "assignments, lab records, experiments, class tasks",
  Misc: "anything that does not clearly fit the others",
};

// Temporary / system files - never touch
const SKIP_EXTENSIONS = new Set([".crdownload", ".part", ".tmp", ".download"]);
const SKIP_NAMES = new Set(["desktop.ini", "thumbs.db"]);
// ------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getCategory(ext) {
  ext = ext.toLowerCase();
  for (const [category, extensions] of Object.entries(CATEGORIES)) {
    if (extensions.includes(ext)) return category;
  }
  return "Others";
}

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const normalizeName = (str) => str.toLowerCase().replace(/[_\-.()]+/g, " ").replace(/\s+/g, " ").trim();

/** Name rules: "NPTEL_hall_ticket.pdf" -> "nptel hall ticket" -> matches "hall ticket" */
function matchNameRule(name, rules = NAME_RULES) {
  const clean = normalizeName(name);
  for (const rule of rules) {
    for (const raw of rule.keywords) {
      const kw = normalizeName(String(raw));
      if (kw && new RegExp("\\b" + escapeRegex(kw)).test(clean)) return rule.folder;
    }
  }
  return null;
}

/** Make a safe folder name (max 2 levels, no ".." or illegal Windows characters) */
function cleanFolder(name) {
  const parts = String(name || "")
    .replace(/\\/g, "/")
    .split("/")
    .map((x) => x.replace(/[<>:"|?*\x00-\x1f]/g, "").trim().replace(/[. ]+$/, ""))
    .filter((x) => x && x !== "." && x !== "..");
  return parts.slice(0, 2).join("/");
}

/** Validate rules coming from the UI */
function cleanRules(input) {
  const out = [];
  for (const r of Array.isArray(input) ? input : []) {
    const folder = cleanFolder(r && r.folder);
    if (!folder) continue;
    const words = [
      ...new Set(
        (Array.isArray(r.keywords) ? r.keywords : [])
          .map((k) => String(k).toLowerCase().replace(/\s+/g, " ").trim().slice(0, 40))
          .filter(Boolean)
      ),
    ].slice(0, 100);
    const existing = out.find((o) => o.folder.toLowerCase() === folder.toLowerCase());
    if (existing) existing.keywords = [...new Set([...existing.keywords, ...words])];
    else out.push({ folder, keywords: words });
  }
  return out.slice(0, 30);
}

function shouldSkip(name, ext) {
  return (
    name.startsWith(".") ||
    name.startsWith("~$") || // Office lock files
    SKIP_NAMES.has(name.toLowerCase()) ||
    SKIP_EXTENSIONS.has(ext)
  );
}

/** Decide folder WITHOUT AI. needsAI = true means "Documents/<AI decides>" */
function classify(name, ext, rules = NAME_RULES) {
  const byName = matchNameRule(name, rules);
  if (byName) return { folder: byName, needsAI: false };

  const category = getCategory(ext);
  if (category === "Documents") {
    if (DOC_EXT_FOLDERS[ext]) return { folder: `Documents/${DOC_EXT_FOLDERS[ext]}`, needsAI: false };
    if (AI_EXTENSIONS.has(ext)) return { folder: "Documents", needsAI: true };
  }
  return { folder: category, needsAI: false };
}

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function uniquePath(target) {
  if (!(await exists(target))) return target;
  const { dir, name, ext } = path.parse(target);
  let counter = 1;
  while (true) {
    const candidate = path.join(dir, `${name} (${counter})${ext}`);
    if (!(await exists(candidate))) return candidate;
    counter++;
  }
}

async function safeMove(from, to) {
  try {
    await fs.rename(from, to);
  } catch (err) {
    if (err.code === "EXDEV") {
      await fs.copyFile(from, to);
      await fs.unlink(from);
    } else {
      throw err;
    }
  }
}

async function waitUntilStable(filePath, tries = 10) {
  let last = -1;
  for (let i = 0; i < tries; i++) {
    let size;
    try {
      size = (await fs.stat(filePath)).size;
    } catch {
      return false;
    }
    if (size === last) return true;
    last = size;
    await sleep(1000);
  }
  return false;
}

// ---------- GROQ AI ----------
async function groqClassifyBatch(names, apiKey) {
  const folderHelp = Object.entries(AI_FOLDERS).map(([k, v]) => `- ${k}: ${v}`).join("\n");
  const list = names.map((n, i) => `${i + 1}. ${n}`).join("\n");

  const body = {
    model: GROQ_MODEL,
    temperature: 0,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          "You sort a college student's document files into folders using ONLY the file name.\n" +
          "Allowed folders:\n" + folderHelp + "\n\n" +
          'Reply ONLY with JSON mapping each number to a folder, like {"1":"Resumes","2":"Study_Notes"}. ' +
          "Use only the allowed folder names. If unsure, use Misc.",
      },
      { role: "user", content: list },
    ],
  };

  if (GROQ_MODEL.includes("gpt-oss")) body.reasoning_effort = "low";

  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(GROQ_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status === 429) {
      await sleep(5000 * (attempt + 1)); // rate limit - wait and retry
      continue;
    }
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 200);
      throw new Error(`Groq error ${res.status}: ${detail}`);
    }
    const data = await res.json();
    const parsed = JSON.parse(data.choices[0].message.content);

    const result = new Map();
    names.forEach((name, i) => {
      const folder = parsed[String(i + 1)];
      result.set(name, AI_FOLDERS[folder] ? folder : "Misc");
    });
    return result;
  }
  throw new Error("Groq rate limit - try again in a minute");
}

function createOrganizer(source = DEFAULT_SOURCE, opts = {}) {
  const onLog = opts.onLog || console.log;
  const apiKey = opts.apiKey || process.env.GROQ_API_KEY;
  const aiEnabled = opts.ai !== undefined ? opts.ai && !!apiKey : !!apiKey;
  const logFile = path.join(source, ".organizer_log.json");
  const aiCache = new Map(); // file name -> folder
  let rules = opts.rules || NAME_RULES;

  let queue = Promise.resolve();
  const enqueue = (fn) => {
    const job = queue.then(fn, fn);
    queue = job.catch(() => {});
    return job;
  };

  async function loadLog() {
    try {
      return JSON.parse(await fs.readFile(logFile, "utf-8"));
    } catch {
      return [];
    }
  }
  async function saveLog(entries) {
    await fs.writeFile(logFile, JSON.stringify(entries, null, 2), "utf-8");
  }

  /** Ask AI for many names at once (fills the cache) */
  async function prefetchAI(names) {
    if (!aiEnabled) return;
    const todo = [...new Set(names)].filter((n) => !aiCache.has(n));
    for (let i = 0; i < todo.length; i += AI_BATCH_SIZE) {
      const batch = todo.slice(i, i + AI_BATCH_SIZE);
      try {
        const result = await groqClassifyBatch(batch, apiKey);
        for (const [n, f] of result) aiCache.set(n, f);
        onLog(`AI classified ${Math.min(i + AI_BATCH_SIZE, todo.length)}/${todo.length} documents`);
      } catch (err) {
        onLog(`AI failed (${err.message}) - those files stay in Documents/`);
      }
    }
  }

  async function aiFolder(name) {
    if (!aiEnabled) return null;
    if (!aiCache.has(name)) await prefetchAI([name]);
    return aiCache.get(name) || null;
  }

  async function moveFile(filePath, dryRun = false, rulesOnly = false) {
    return enqueue(async () => {
      const name = path.basename(filePath);
      const ext = path.extname(name).toLowerCase();
      if (shouldSkip(name, ext)) return null;

      let stat;
      try {
        stat = await fs.stat(filePath);
      } catch {
        return null;
      }
      if (!stat.isFile()) return null;

      let { folder, needsAI } = classify(name, ext, rules);
      if (needsAI && rulesOnly) return null; // already sorted: only name rules may move it
      if (needsAI) {
        const sub = await aiFolder(name);
        if (sub) folder = `Documents/${sub}`;
      }

      const targetDir = path.join(source, ...folder.split("/"));
      if (path.resolve(path.dirname(filePath)) === path.resolve(targetDir)) return null; // already there

      if (dryRun) {
        onLog(`[DRY RUN] ${name} -> ${folder}/`);
        return { name, folder, dryRun: true };
      }

      if (!(await waitUntilStable(filePath))) {
        onLog(`Skipped (still changing): ${name}`);
        return null;
      }

      const target = await uniquePath(path.join(targetDir, name));
      try {
        await fs.mkdir(targetDir, { recursive: true });
        await safeMove(filePath, target);
      } catch (err) {
        onLog(`Could not move ${name}: ${err.message}`);
        return null;
      }

      const log = await loadLog();
      log.push({ from: filePath, to: target, time: new Date().toISOString() });
      await saveLog(log);

      onLog(`Moved: ${name} -> ${folder}/`);
      return { name, folder, from: filePath, to: target };
    });
  }

  /** Collect the docs that need AI, ask in batches, then move */
  async function processFolder(dir, dryRun, rulesOnly = false) {
    let items = [];
    try {
      items = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const files = items.filter((d) => d.isFile()).map((d) => d.name);

    const aiNames = files.filter((n) => {
      const ext = path.extname(n).toLowerCase();
      return !shouldSkip(n, ext) && classify(n, ext, rules).needsAI;
    });
    if (aiNames.length && !rulesOnly) {
      onLog(aiEnabled ? `Asking Groq AI about ${aiNames.length} documents...` : "AI is off - documents stay in Documents/");
      await prefetchAI(aiNames);
    }

    for (const n of files) await moveFile(path.join(dir, n), dryRun, rulesOnly);
  }

  async function organizeOnce(dryRun = false) {
    await processFolder(source, dryRun);
    onLog("Done.");
  }

  /** Re-sort files already sorted: Documents/ (+ its sub-folders, name rules only) and Images/ */
  async function reorganize(dryRun = false) {
    const docs = path.join(source, "Documents");
    await processFolder(docs, dryRun);
    let subs = [];
    try {
      subs = (await fs.readdir(docs, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      /* no Documents folder yet */
    }
    for (const sub of subs) await processFolder(path.join(docs, sub), dryRun, true);
    await processFolder(path.join(source, "Images"), dryRun);
    onLog("Done.");
  }

  async function undo() {
    return enqueue(async () => {
      const log = await loadLog();
      if (log.length === 0) {
        onLog("Nothing to undo.");
        return;
      }
      for (const entry of log.reverse()) {
        if (await exists(entry.to)) {
          await fs.mkdir(path.dirname(entry.from), { recursive: true });
          const restore = await uniquePath(entry.from);
          await safeMove(entry.to, restore);
          onLog(`Restored: ${path.basename(restore)}`);
        }
      }
      await saveLog([]);
      onLog("Undo complete.");
    });
  }

  async function watch() {
    const chokidar = require("chokidar");
    await organizeOnce();

    const watcher = chokidar.watch(source, {
      depth: 0,
      ignoreInitial: true,
      ignored: (p) => path.basename(p).startsWith("."),
      awaitWriteFinish: { stabilityThreshold: 2000, pollInterval: 200 },
    });
    watcher.on("add", (filePath) => moveFile(filePath));
    onLog(`Watching ${source} ... AI: ${aiEnabled ? "ON" : "OFF"} (Ctrl+C to stop)`);
    return watcher;
  }

  const setRules = (r) => { rules = r; };

  return { source, aiEnabled, moveFile, organizeOnce, reorganize, undo, watch, setRules };
}

module.exports = {
  createOrganizer, classify, matchNameRule, cleanRules, cleanFolder,
  CATEGORIES, DEFAULT_RULES: NAME_RULES,
};

// ---- Run from command line ----
if (require.main === module) {
  const flags = process.argv.slice(2).filter((a) => a.startsWith("--"));
  const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const mode = args[0] || "dry";
  const folder = args[1] || DEFAULT_SOURCE;
  const dry = flags.includes("--dry");

  const organizer = createOrganizer(folder, { ai: !flags.includes("--no-ai") });
  console.log(`Folder: ${folder} | AI: ${organizer.aiEnabled ? "ON" : "OFF"}`);

  (async () => {
    switch (mode) {
      case "dry":
        await organizer.organizeOnce(true);
        break;
      case "once":
        await organizer.organizeOnce();
        break;
      case "reorganize":
        await organizer.reorganize(dry);
        break;
      case "undo":
        await organizer.undo();
        break;
      case "watch":
        await organizer.watch();
        break;
      default:
        console.log("Use: dry | once | watch | undo | reorganize [--dry] [--no-ai]");
    }
  })().catch((err) => {
    console.error("Error:", err.message);
    process.exit(1);
  });
}
