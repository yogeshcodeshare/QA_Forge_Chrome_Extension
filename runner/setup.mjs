/**
 * Setting up a PC for local runs, for the QA Forge Runner.
 *  - playwrightTools: which Playwright downloads a project needs (from its playwright-core/browsers.json) and
 *    whether they are on this PC (ffmpeg records videos of failed tests; chromium is Playwright's own browser).
 *  - pickFolder: the operating system's own folder dialog (the extension can't see real folder paths).
 *  - commands to clone a project repo and install it (fixed programs, arguments as arrays, no shell).
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export function browsersDir() {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.PLAYWRIGHT_BROWSERS_PATH !== '0') return process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), 'AppData', 'Local'), 'ms-playwright');
  if (process.platform === 'darwin') return path.join(homedir(), 'Library', 'Caches', 'ms-playwright');
  return path.join(homedir(), '.cache', 'ms-playwright');
}

const FOLDER = { chromium: 'chromium', 'chromium-headless-shell': 'chromium_headless_shell', ffmpeg: 'ffmpeg', webkit: 'webkit', firefox: 'firefox' };

/** G11: browser names (Playwright projects in the template) and the Playwright download each needs. */
export const BROWSER_ENGINE = { chromium: 'chromium', 'mobile-chrome': 'chromium', webkit: 'webkit', 'mobile-safari': 'webkit', firefox: 'firefox' };

/** "webkit,mobile-safari" → { list: ['webkit','mobile-safari'], engines: ['webkit'] }; unknown names → error. */
export function parseBrowsers(value) {
  const list = [...new Set(String(value ?? '').split(',').map((b) => b.trim()).filter(Boolean))];
  const bad = list.filter((b) => !BROWSER_ENGINE[b]);
  if (bad.length) return { error: `Unknown browser: ${bad.join(', ')}. Use: ${Object.keys(BROWSER_ENGINE).join(', ')}` };
  return { list, engines: [...new Set((list.length ? list : ['chromium']).map((b) => BROWSER_ENGINE[b]))] };
}

/** { ffmpeg: {revision, installed}, chromium: {...}, 'chromium-headless-shell': {...} } for this project's Playwright. */
export function playwrightTools(projectDir, dir = browsersDir()) {
  const out = {};
  let list = [];
  try {
    list = JSON.parse(readFileSync(path.join(projectDir, 'node_modules', 'playwright-core', 'browsers.json'), 'utf8')).browsers ?? [];
  } catch {
    return out;
  }
  for (const b of list) {
    if (!FOLDER[b.name]) continue;
    out[b.name] = { revision: b.revision, installed: existsSync(path.join(dir, `${FOLDER[b.name]}-${b.revision}`)) };
  }
  return out;
}

/** The npm command line script next to this Node (spawned with node itself: no shell, works for .cmd-less setups). */
export function npmCli() {
  const base = path.dirname(process.execPath);
  const c = [path.join(base, 'node_modules', 'npm', 'bin', 'npm-cli.js'), path.join(base, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')];
  return c.find((f) => existsSync(f)) ?? null;
}

export const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

/** Steps to put a project repo on this PC: clone, install packages, install the video recorder. */
export function cloneSteps(parentDir, repo) {
  const name = repo.split('/')[1].replace(/\.git$/, '');
  const target = path.join(parentDir, name);
  const npm = npmCli();
  return {
    target,
    steps: [
      { label: `Downloading ${repo} (git clone)`, cmd: 'git', args: ['clone', `https://github.com/${repo}.git`, target], cwd: parentDir },
      ...(npm ? [{ label: 'Installing packages (npm ci)', cmd: process.execPath, args: [npm, 'ci', '--no-audit', '--no-fund'], cwd: target }] : []),
      { label: 'Installing the video recorder for failed tests (Playwright ffmpeg)', cmd: process.execPath, args: [path.join(target, 'node_modules', '@playwright', 'test', 'cli.js'), 'install', 'ffmpeg'], cwd: target },
    ],
  };
}

/** Windows: the Explorer-style folder picker (COM IFileOpenDialog with FOS_PICKFOLDERS), compiled by PowerShell. */
export const MODERN_PICKER = `using System;
using System.Runtime.InteropServices;
namespace QaForge {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class FileOpenDialogCo {}
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem ppsi);
    void GetDisplayName(uint sigdn, [MarshalAs(UnmanagedType.LPWStr)] out string name);
    void GetAttributes(uint mask, out uint attribs);
    void Compare(IShellItem psi, uint hint, out int order);
  }
  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileOpenDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(uint count, IntPtr specs);
    void SetFileTypeIndex(uint index);
    void GetFileTypeIndex(out uint index);
    void Advise(IntPtr events, out uint cookie);
    void Unadvise(uint cookie);
    void SetOptions(uint fos);
    void GetOptions(out uint fos);
    void SetDefaultFolder(IShellItem psi);
    void SetFolder(IShellItem psi);
    void GetFolder(out IShellItem psi);
    void GetCurrentSelection(out IShellItem psi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
    void GetResult(out IShellItem psi);
  }
  public static class FolderPicker {
    public static string Pick(IntPtr owner, string title) {
      IFileOpenDialog d = (IFileOpenDialog)new FileOpenDialogCo();
      uint fos; d.GetOptions(out fos);
      d.SetOptions(fos | 0x20 | 0x40 | 0x800); // pick folders, file system only, path must exist
      d.SetTitle(title);
      d.SetOkButtonLabel("Select folder");
      int hr = d.Show(owner);
      if (hr == unchecked((int)0x800704C7)) return null; // cancelled
      if (hr != 0) throw new Exception("IFileOpenDialog.Show failed: 0x" + hr.ToString("X8"));
      IShellItem item; d.GetResult(out item);
      string p; item.GetDisplayName(0x80058000, out p); // SIGDN_FILESYSPATH
      return p;
    }
  }
}`;

/** The OS folder dialog. Resolves to the chosen path, or null when cancelled. */
export function pickFolder(title = 'Choose a folder') {
  return new Promise((resolve) => {
    const done = (err, out, errOut) => {
      if (err && process.env.QA_FORGE_RUNNER_DEBUG === '1') process.stderr.write(`[pick-folder] ${err.message}\n${errOut}\n`);
      resolve(err ? null : String(out).trim() || null);
    };
    if (process.platform === 'win32') {
      // The modern Explorer-style picker (IFileOpenDialog, "pick folders"); the old tree dialog only if that fails.
      const t = title.replace(/'/g, "''");
      const script = [
        'Add-Type -AssemblyName System.Windows.Forms',
        '$o = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }',
        'try {',
        `  Add-Type -TypeDefinition @'\n${MODERN_PICKER}\n'@`,
        `  $p = [QaForge.FolderPicker]::Pick($o.Handle, '${t}')`,
        '  if ($p) { [Console]::Out.Write($p) }',
        '} catch {',
        '  [Console]::Error.WriteLine($_.Exception.Message)',
        '  $d = New-Object System.Windows.Forms.FolderBrowserDialog',
        `  $d.Description = '${t}'`,
        '  $d.ShowNewFolderButton = $true',
        "  if ($d.ShowDialog($o) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }",
        '}',
      ].join('\n');
      execFile('powershell.exe', ['-NoProfile', '-STA', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 300_000 }, done);
    } else if (process.platform === 'darwin') {
      execFile('osascript', ['-e', `POSIX path of (choose folder with prompt "${title.replace(/"/g, '')}")`], { timeout: 300_000 }, done);
    } else {
      execFile('zenity', ['--file-selection', '--directory', `--title=${title}`], { timeout: 300_000 }, done);
    }
  });
}
