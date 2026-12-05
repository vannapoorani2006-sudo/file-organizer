# File Organizer (Electron + React)

Desktop app that sorts a folder (Downloads by default) into category folders.
Rules: file name rules (Personal) -> extension rules -> Groq AI for documents.

## Run
    npm install
    npm run dev        (development, hot reload)
    npm start          (build + run like a normal app)

## Groq key
Paste it inside the app (stored encrypted with Windows DPAPI),
or set the GROQ_API_KEY environment variable.

## Safety
- Preview (dry run) is ON by default
- Every move is logged -> "Undo moves"
- Drive roots / your whole user folder / Windows folder are refused
- Only one copy of the app can run at a time

## Background mode (tray + auto-start)
- Closing the window hides it to the system tray (right-click tray icon -> Quit to exit)
- "Start auto-watch automatically" begins watching when the app opens
- "Launch with Windows" starts the app hidden at login (works with `npm start` or the installed app, not `npm run dev`)
- At login the app waits ~20 seconds before watching, so the network is ready for AI calls

## Build the Windows installer
    npm run dist
Output: release/File-Organizer-Setup-<version>.exe  (one-click install, no admin needed)

Notes
- Run the terminal as Administrator, or enable Windows Developer Mode, if electron-builder fails
  with "Cannot create symbolic link" while extracting winCodeSign.
- Before installing, switch OFF "Launch with Windows" in the npm-start version and quit it from the tray,
  then switch it ON again inside the installed app.

## Name rules editor
Rules map file-name keywords to folders (checked first, top to bottom, before file type and AI):
- Personal: aadhar, marksheet, id card ... (default)
- Add your own, e.g. Finance: invoice, salary slip
- Files that match a rule are never sent to the AI
- Rules are stored in settings.json (AppData) and apply to new files immediately
- "Re-sort" applies rules to files already sorted (Documents/, its sub-folders, Images/);
  files already inside Documents sub-folders are only moved by name rules, never re-classified by the AI
