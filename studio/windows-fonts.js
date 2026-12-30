'use strict';
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');

// WPF exposes localized family names as well as the canonical name used for playback.
const list = [
  "$ErrorActionPreference = 'Stop'",
  '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
  'Add-Type -AssemblyName PresentationCore',
  '$families = foreach ($f in [Windows.Media.Fonts]::SystemFontFamilies) {',
  '  [pscustomobject]@{name=$f.Source; aliases=@($f.FamilyNames.Values)}',
  '}',
  'ConvertTo-Json -InputObject @($families) -Depth 3 -Compress',
].join('\n');

module.exports = async function windowsFonts() {
  const shell = path.join(
    process.env.SystemRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const { stdout } = await promisify(execFile)(
    shell,
    ['-NoProfile', '-NonInteractive', '-Command', list],
    {
      windowsHide: true,
      timeout: 15000,
      maxBuffer: 8 * 1024 * 1024,
      encoding: 'utf8',
    },
  );
  return JSON.parse(stdout.replace(/^\uFEFF/, ''));
};
