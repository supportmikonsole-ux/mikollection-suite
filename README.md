# MiKollection packages

One program that holds several MiKollection apps, built as two packages:

- **MiKollection for Choirs**
- **MiKollection for Theatre**

Both hold MiKast, MiStage, MiKue and MiKostume. Choirs also has MiKhoral, and Theatre MiKallbook. The full plan is `claude/MiKollection_Packages_Plan.md` in the Project.

## Running it

This folder must sit beside the app folders (`mikast-app`, `mistage-app`, `mikue-app`, `mikostume-app`, `mikhoral-app`, `mikallbook`). `mikostume-app` needs its `node_modules` (its iPhone photo reader): if it is missing, run `npm install` there once.

```
npm install        (once)
npm start          MiKollection for Choirs
npm run theatre    MiKollection for Theatre
```

`npm start` first copies the current app files into `tools/`. It only reads the app folders. Edit an app in its own folder, never in `tools/`.

## Files

| File | What it does |
|---|---|
| `main.js` | Starts the program: Home, Go To menu, double-clicked files, Exit |
| `tool-host.js` | Runs each app's own `main.js`, unchanged, in its own compartment |
| `nav-preload.js` | The tabs at the lower left |
| `home.html`, `home.css`, `home.js`, `home-preload.js` | Home screen |
| `packages/choirs.json`, `packages/theatre.json` | Which apps each package holds, in order, and any start-screen choices it leaves out (`startTiles`) |
| `packages/apps.json` | Each app's name, folder, colors, file type and Save messages |
| `page-add/<app>.js` | What a package adds to an app's page: linked files follow each other by themselves, and MiKue's sound goes on until everything really closes |
| `page-add/all.js` | Added to every app's page: a new file offers to link to the production's MiKast |
| `copies.js`, `home-copies.js` | Copy for Another Computer, Copy for an Operator and Bring Back Changes, and their windows on Home |
| `open-notes.js` | Who has a file of a shared folder open |
| `gather.js`, `home-gather.js` | Gather Existing Files: copies files made before into a production's folder, and its window on Home |
| `sample.js`, `samples/` | The sample show: Utilities ▸ Open the Sample Show… copies it into Documents. `sample` in `packages/<package>.json` names it, and `sampleLibrary` a school year's MiKhoral library |
| `guides/` | The Getting Started guides (Utilities ▸ Getting Started Guide; `guide` in `packages/<package>.json`) |
| `production.js` | A production's (or school year's) folder: finds its files, corrects links, places first Saves |
| `sync-apps.js` | Copies the apps in |
| `builder.config.js` | What each Windows installer holds, and its file types |
| `build/` | The packages' icons (`made-*.nsh` is written by `builder.config.js`) |
| `tools/`, `shared/` | Made by `sync-apps.js`. In git, because GitHub builds from them: it doesn't have the app folders |
| `.github/workflows/build.yml` | Builds the installers on GitHub |

## Installers (Phase 6)

### Windows, on this computer

```
npm install              (once more, for electron-builder)
npm run build:win        both; build:choirs or build:theatre for one
```

They go to `dist\choirs` and `dist\theatre`. Unsigned. The version is this folder's `package.json`.

### Mac, on GitHub

GitHub builds from the copies of the apps in `tools/`, as last committed. So after changing an app:

```
npm run sync
git add -A
git commit -m "What changed"
git push
```

Then on GitHub: Actions ▸ Build installers ▸ Run workflow. The repository must be **private**: `tools/` holds MiKue's Freesound key, as MiKue's own repository does.

### What to know

- An installed package knows which it is from `miPackage` in its own `package.json`. `samples/`, `guides/` and the file icons sit beside its archive (`resources`), and MiKostume's iPhone photo reader outside it.
- A new `.js`, `.html` or `.css` file in this folder is included by itself. A new folder must be added to `files` in `builder.config.js`.
- **File types** are written by the installer script `builder.config.js` makes, under names of the package's own (`MiKollection.Choirs.mikast`). The last one installed opens a file by double-click; Open with lists the others. Uninstalling hands each type back to the other package, or else to the separate app, if installed.
- A `.mikollection` file made in the other package asks before it opens (once).

## Where settings go

Windows: `%APPDATA%\mikollection-choirs` and `%APPDATA%\mikollection-theatre`, with a folder for each app inside. The standalone apps' settings aren't read or changed. (Copying them over is Phase 4.)

## Adding an app

Add it to `packages/apps.json` and to the package's list. Its unsaved title must end in ` *`, and its page needs `dirty` and `modalOpen()`, as all the suite's apps have.

What `page-add/<app>.js` can give the package (all optional):

- `window.__miSaved()`: another app has saved a file
- `window.__miExitAsk()`: true when Exit should ask here even with nothing unsaved
- `window.__miClosing()`: every app is ready and the package is closing

## Living beside the separate apps (Phase 4)

- `carry-over.js`: the first time, each app's recent files, folders and preferences come over from the separate app. Its own folder is only read, and what is already set in the package stays. `carried.json` in the package's settings folder says what is done; delete it to have them looked at again.
- `other-copies.js`: says so when an app is also open on its own, or in the other package.
- `tool-host.js`: Save asks first if the file was changed by something else since it was opened (MiKast asks this itself: `savesCheck` in `packages/apps.json`). Quiet saving from `page-add/` checks `miPackage.fileChanged()` and leaves such a file alone.
- Home has **Open…** (Ctrl+O). A file given on the command line opens in its app without Home.

## One folder for a production (Phase 5a)

`production.js`. New Production… (New School Year… in Choirs) makes a folder with a `.mikollection` file in it. That file only marks the folder and says what it is; the app files are found by looking in the folder.

- An app opens on its file in the folder: the one used last on this computer, or the one saved last. `production-settings.json` in the package's settings folder remembers that, and the recent productions.
- A new file's first Save goes to `<App>/<name>/<name>.<ext>` with no window. It asks for a name when the app has a file there already, or is in `askName` (`packages/choirs.json`). An app in `outside` is never put there.
- When a file is read from a production's folder, its links to other apps' files are pointed at the same folder's, matched by id (`fixLinks`). The apps themselves aren't changed, and other links are left alone.
- **Save All** (Ctrl+Alt+S) is in Go To and on Home. `packages/apps.json` names each app's own save function (`saveFn`) and the name its file has in what Open returns (`dataKey`).
- An app gets the file it is to open only after `page-add/` is in its page (`t.dressed` in `tool-host.js`).

## Gather Existing Files (Phase 5b)

`gather.js` finds app files (the recent ones, what they link to, and any folder the user adds), copies the ticked ones into the folder and checks each copy against its original. The originals are only read.

- `KEEPS` says what each app keeps beside its file. Anything else in the file's folder is named, not copied. When an app starts keeping something new beside its file, add it there and to `SKIP` in `production.js`.
- A picture, sound or script kept somewhere else is brought into the folder, and the copy points at it.
- A MiKostume file linked to another version of the MiStage file has its scenes matched by name. The user checks them; the copy gets the new ids and MiKostume brings in the names and order when it opens.
- The copies' links are corrected in the files as well, for the separate apps.

## A school year (Phase 5c)

- A MiKhoral library stays outside the year's folder (`outside` in `packages/choirs.json`). The `.mikollection` file names it (`library`: id, name, path, rel), and `production-settings.json` remembers where this computer has it. Home, or MiKhoral itself, asks once when none is chosen or it can't be found.
- With the year open, the library's MiKast links and MiStage's programs follow the year and its library (`fixLinks`).
- `page-add/mikhoral.js` offers to take borrowers from the year's MiKast, once per computer. Then it offers to unlink rosters linked before it, saying which open check-outs, planned programs and planned festivals still use them.
- An app about to choose another app's file is offered the production's own first, with Another File… for a different one (`chooseOwn` in `tool-host.js`; both packages).

## MiKast's words in Choirs

`page-add/mikast.js` changes MiKast's own wording to a choir's (Roster for Production, singers for cast) in the Choirs package only. When a sentence with "production", "cast" or "company" is added or reworded in MiKast, check it there. `dialogWords` in `packages/choirs.json` does the same for its Open and Save windows, and `about` for its line on Home. `fileWords` changes phrases in the app's own files as they are read (the sign-in page: director for stage manager); the copy in `tools/` stays as it is.

## Other computers (Phase 5d)

- **Copy** (`copyTo`) copies the folder, or without private details: `SHARED` says what each app's part takes along then, and `strip` what is taken out of MiKast's and MiKallbook's files. When an app starts keeping something private, add it there. The finished copy is searched for every phone, email and sign-in number.
- **Copy for an Operator** (`operator`, `copyOperator`) copies only MiKue's and MiKallbook's files, for a computer with just those apps. MiKallbook's goes without reports and links; for a department that calls mics, `mic-names.json` beside it holds the mic plot and its wearers' short names, in the shape MiKallbook reads from a MiKast file. It has no `.mikollection` file, so nothing is brought back from it.
- **Bring Back** (`compare`, `bring`) goes by each app file's state at the time of the copy, kept in the copy's `.mikollection` file (`place`, `chain`, `seen`). `STATE` and `ASIDE` say what counts as a change. What is replaced goes into `Replaced\` in the production's folder, which nothing else looks in.
- MiKast from a copy without private details is never brought back. With only one of MiKast and MiKostume brought back, `settleMeas` gives MiKostume the measurements as they were at the copy, so it sends, takes or asks as usual.
- **Shared folders:** `open-notes.js` keeps a note in `.open` for each file open here. A second version left by a synced drive ("Show-DELL.mikast") is listed on Home and never opened by itself (`dup` in `production.js`). Run phone sign-in on one computer only.
