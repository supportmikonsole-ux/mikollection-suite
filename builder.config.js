'use strict';
/**
 * MiKollection packages: what each installer holds (electron-builder).
 *
 *   npm run build:choirs    dist\choirs\MiKollection for Choirs Setup <version>.exe
 *   npm run build:theatre   dist\theatre\MiKollection for Theatre Setup <version>.exe
 *   npm run build:win       both
 *
 * GitHub Actions makes the Mac ones (.github/workflows/build.yml), as dist/<package>/*.dmg.
 *
 * MI_PACKAGE says which package. sync-apps.js runs first and fills tools/ and
 * shared/ (GitHub uses the ones last committed). On Windows, the file types are registered by the script made in build/ below, not
 * by electron-builder's own "fileAssociations": the two packages and the separate
 * apps share file types, and removing one mustn't leave the others' files with
 * nothing to open them.
 */
const fs = require('fs');
const path = require('path');

const which = process.env.MI_PACKAGE;
if (!['choirs', 'theatre'].includes(which)) throw new Error('Use npm run build:choirs, build:theatre or build:win.');
const readJson = p => JSON.parse(fs.readFileSync(path.join(__dirname, p), 'utf8'));
const PKG = readJson(`packages/${which}.json`), REG = readJson('packages/apps.json');
const FOLDERS = [`samples/${PKG.sample}`, ...(PKG.sampleLibrary ? [`samples/${PKG.sampleLibrary}`] : [])];
for (const p of ['shared/mi-theme.css', `guides/${PKG.guide}`, `build/${which}.ico`, `build/${which}.icns`, ...FOLDERS, ...PKG.apps.map(id => `tools/${id}/app-info.json`), ...PKG.apps.flatMap(id => ['ico', 'icns'].map(k => `tools/file-icons/${REG[id].exts[0]}.${k}`))]) {
  if (!fs.existsSync(path.join(__dirname, p))) throw new Error(`${p} is missing, so the installer can't be made.`);
}

// ── File types (Windows) ──────────────────────────────────────────────────
const KEY = { choirs: 'MiKollection.Choirs', theatre: 'MiKollection.Theatre' };
const other = which === 'choirs' ? 'theatre' : 'choirs';
const inOther = readJson(`packages/${other}.json`).apps;
const nsis = s => String(s).replace(/\$/g, '$$$$').replace(/"/g, '$\\"');
const TYPES = [
  { ext: 'mikollection', says: PKG.production.noun === 'Production' ? 'MiKollection Production' : 'MiKollection School Year', icon: 'package', others: [`${KEY[other]}.mikollection`] },
  ...PKG.apps.map(id => {
    const info = readJson(`tools/${id}/app-info.json`), ext = REG[id].exts[0];
    // Who else may open it, in order: the other package, then the separate app
    return { ext, says: info.fileClass || `${REG[id].name} File`, icon: ext, others: [...(inOther.includes(id) ? [`${KEY[other]}.${ext}`] : []), ...(info.fileClass ? [info.fileClass] : [])] };
  })
];
const CLS = 'Software\\Classes\\';
const NOTIFY = "  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'";
const script = [
  '; Made by builder.config.js. Changes here are lost.',
  '!macro customInstall',
  ...TYPES.flatMap(t => { const c = `${KEY[which]}.${t.ext}`; return [
    `  WriteRegStr SHELL_CONTEXT "${CLS}${c}" "" "${nsis(t.says)}"`,
    `  WriteRegStr SHELL_CONTEXT "${CLS}${c}\\DefaultIcon" "" "$INSTDIR\\resources\\file-icons\\${t.icon}.ico"`,
    `  WriteRegStr SHELL_CONTEXT "${CLS}${c}\\shell" "" "open"`,
    `  WriteRegStr SHELL_CONTEXT "${CLS}${c}\\shell\\open" "" "Open with ${nsis(PKG.name)}"`,
    `  WriteRegStr SHELL_CONTEXT "${CLS}${c}\\shell\\open\\command" "" '"$INSTDIR\\\${APP_EXECUTABLE_FILENAME}" "%1"'`,
    `  WriteRegStr SHELL_CONTEXT "${CLS}.${t.ext}" "" "${c}"`,
    `  WriteRegNone SHELL_CONTEXT "${CLS}.${t.ext}\\OpenWithProgids" "${c}"`
  ]; }),
  NOTIFY,
  '!macroend',
  '',
  '; A file type that is still this package’s goes to whoever else can open it',
  '!macro customUnInstall',
  '  Push $R8',
  '  Push $R9',
  ...TYPES.flatMap(t => { const c = `${KEY[which]}.${t.ext}`; return [
    `  DeleteRegKey SHELL_CONTEXT "${CLS}${c}"`,
    `  DeleteRegValue SHELL_CONTEXT "${CLS}.${t.ext}\\OpenWithProgids" "${c}"`,
    `  ReadRegStr $R8 SHELL_CONTEXT "${CLS}.${t.ext}" ""`,
    `  \${If} $R8 == "${c}"`,
    `    DeleteRegValue SHELL_CONTEXT "${CLS}.${t.ext}" ""`,
    ...t.others.slice().reverse().flatMap(o => [               // the first in the list is written last
      `    ReadRegStr $R9 HKCU "${CLS}${nsis(o)}\\shell\\open\\command" ""`,       // for this user, or for everyone
      '    ${If} $R9 == ""',
      `      ReadRegStr $R9 HKLM "${CLS}${nsis(o)}\\shell\\open\\command" ""`,
      '    ${EndIf}',
      '    ${If} $R9 != ""',
      `      WriteRegStr SHELL_CONTEXT "${CLS}.${t.ext}" "" "${nsis(o)}"`,
      '    ${EndIf}'
    ]),
    '  ${EndIf}',
    `  DeleteRegKey /ifempty SHELL_CONTEXT "${CLS}.${t.ext}\\OpenWithProgids"`,
    `  ReadRegStr $R9 SHELL_CONTEXT "${CLS}.${t.ext}" ""`,
    '  ${If} $R9 == ""',
    `    DeleteRegKey /ifempty SHELL_CONTEXT "${CLS}.${t.ext}"`,
    '  ${EndIf}'
  ]; }),
  '  Pop $R9',
  '  Pop $R8',
  NOTIFY,
  '!macroend',
  ''
].join('\r\n');
if (process.platform !== 'darwin') fs.writeFileSync(path.join(__dirname, 'build', `made-${which}.nsh`), '\uFEFF' + script);

module.exports = {
  appId: PKG.appId,
  productName: PKG.name,
  copyright: 'Copyright © 2026 Michael A. Pierson',
  // The package's own package.json: its name, and which package it is (main.js reads miPackage)
  extraMetadata: { name: PKG.id, productName: PKG.name, description: PKG.name, miPackage: which },
  publish: null,                  // nothing is uploaded, and no update file is made
  npmRebuild: false,
  directories: { output: `dist/${which}`, buildResources: 'build' },
  files: [
    '*.js', '!builder.config.js', '!sync-apps.js',
    '*.html', '*.css', 'packages/**', 'page-add/**', 'shared/**',
    ...PKG.apps.map(id => `tools/${id}/**`),
    'tools/mikostume/node_modules/**'
  ],
  // MiKostume's iPhone photo reader runs outside the archive, as in its own installer
  asarUnpack: ['tools/mikostume/heic-worker.js', 'tools/mikostume/node_modules/**'],
  // Beside the archive: copied for the user, opened in a window, or shown by Windows
  extraResources: [
    ...FOLDERS.map(f => ({ from: f, to: f })),
    { from: `guides/${PKG.guide}`, to: `guides/${PKG.guide}` }
  ],
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: `build/${which}.ico`,
    extraResources: [
      ...PKG.apps.map(id => ({ from: `tools/file-icons/${REG[id].exts[0]}.ico`, to: `file-icons/${REG[id].exts[0]}.ico` })),
      { from: `build/${which}.ico`, to: 'file-icons/package.ico' }
    ]
  },
  // As the separate apps: one .dmg for Intel and Apple silicon, signed only "ad hoc", which
  // Apple silicon needs to run it at all. macOS keeps track of the file types by itself.
  mac: {
    target: [{ target: 'dmg', arch: ['universal'] }],
    icon: `build/${which}.icns`,
    category: 'public.app-category.productivity',
    identity: '-',
    fileAssociations: TYPES.map(t => ({ ext: t.ext, name: t.says, role: 'Editor', icon: t.icon === 'package' ? `build/${which}.icns` : `tools/file-icons/${t.icon}.icns` }))
  },
  dmg: {
    title: `${PKG.name} \${version}`,
    window: { width: 540, height: 380 },
    contents: [{ x: 130, y: 220, type: 'file' }, { x: 410, y: 220, type: 'link', path: '/Applications' }]
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: PKG.name,
    include: `build/made-${which}.nsh`
  }
};
