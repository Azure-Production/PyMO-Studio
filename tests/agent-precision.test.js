'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Pak = require('../studio/pak');
const Project = require('../studio/project');
const {
  diagnostics,
  checkProject,
  resolveAsset,
  simulateBranch,
  searchScript,
} = require('../studio/agent-precision');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pymo-precision-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const at = (...parts) => path.join(root, ...parts);
  fs.mkdirSync(at('script'));
  fs.writeFileSync(at('gameconfig.txt'), 'gametitle,星夜\nstartscript,Start\n');
  fs.writeFileSync(at('script', 'Start.TXT'), '#say 凛,出发。\n');
  return { at, open: () => Project.open(root) };
}

test('check reports issue metadata, real file names, config lines, and exact counts despite truncation', (t) => {
  const { at, open } = fixture(t);
  fs.appendFileSync(at('gameconfig.txt'), '# the color below is wrong\ntextcolor,orange\n');
  fs.writeFileSync(
    at('script', 'Start.TXT'),
    '#bg station\n#goto NEVER\n' + '#Bogus\n'.repeat(230),
  );
  const report = diagnostics(checkProject(open()));
  assert.equal(report.valid, false);
  assert.equal(report.errors, 3);
  assert.equal(report.warnings, 230);
  assert.equal(report.issues.length, 200);
  assert.equal(report.truncated, true);
  assert.deepEqual(
    report.issues.slice(0, 3).map(({ path, line, code }) => [path, line, code]),
    [
      ['gameconfig.txt', 4, 'INVALID_CONFIG_VALUE'],
      ['script/Start.TXT', 1, 'MISSING_ASSET'],
      ['script/Start.TXT', 2, 'MISSING_LABEL'],
    ],
  );
  assert.equal(report.issues[1].name, 'station');
  assert.equal(report.issues[2].target, 'NEVER');
});

test('asset resolution ranks similar names, reports dimensions, and resolves PAK members', (t) => {
  const { at, open } = fixture(t);
  fs.mkdirSync(at('bg'));
  function imageHeader(width, height) {
    const header = Buffer.from('89504e470d0a1a0a0000000d494844520000000000000000', 'hex');
    header.writeUInt32BE(width, 16);
    header.writeUInt32BE(height, 20);
    return header;
  }
  fs.writeFileSync(at('bg', 'station2.png'), imageHeader(1280, 720));
  fs.writeFileSync(at('bg', 'stations.png'), imageHeader(320, 240));
  fs.writeFileSync(at('bg', 'depot.png'), imageHeader(640, 480));
  const ask = (project, name, limit) => resolveAsset(project, { folder: 'bg', name, limit });
  let project = open();
  const missing = ask(project, 'Station', 1);
  assert.equal(missing.exists, false);
  assert.equal(missing.match, null);
  assert.equal(missing.suggestions.length, 1);
  assert.equal(missing.suggestions[0].file, 'station2.png');
  assert.equal(missing.suggestions[0].scriptName, 'station2');
  assert.deepEqual(missing.suggestions[0].dimensions, { width: 1280, height: 720 });
  const asFilename = ask(project, 'STATION2.PNG');
  assert.equal(asFilename.matchType, 'filename');
  assert.equal(asFilename.scriptName, 'station2');
  assert.deepEqual(asFilename.match.dimensions, { width: 1280, height: 720 });
  assert.throws(() => ask(project, '../station2'), { code: 'INVALID_ARGUMENT' });

  // A differently formatted asset still exists, but cannot by itself be used
  // with this project's .png setting; compatible alternatives are visible.
  fs.writeFileSync(at('bg', 'station.jpg'), Buffer.from('ffd8ffc000080802d0050000', 'hex'));
  project = open();
  const mismatch = ask(project, 'station', 1);
  assert.equal(mismatch.exists, true);
  assert.equal(mismatch.scriptName, null);
  assert.equal(mismatch.match.formatMatches, false);
  assert.deepEqual(mismatch.match.dimensions, { width: 1280, height: 720 });
  assert.equal(mismatch.suggestions[0].file, 'station2.png');

  Pak.pack(at('bg'), at('bg', 'bg.pak'), '.png');
  project = open();
  const packed = ask(project, 'depot');
  assert.equal(packed.match.packed, true);
  assert.equal(packed.match.file, 'DEPOT.png');
  assert.deepEqual(packed.match.dimensions, { width: 640, height: 480 });
});

test('branch simulation reports only reached assets and taken missing jumps', (t) => {
  const { at, open } = fixture(t);
  fs.writeFileSync(
    at('script', 'Start.TXT'),
    [
      '#sel 2',
      '向左',
      '向右',
      '#if FSEL=0,goto LEFT',
      '#if FSEL=0,goto SKIPPED',
      '#goto RIGHT',
      '#label LEFT',
      '#bg station',
      '#chara 0,guide,50,1,120',
      '#bg station',
      '#goto BAD',
      '#label RIGHT',
      '#say 凛,安全。',
    ].join('\n'),
  );
  const project = open();
  const left = simulateBranch(project, { choices: [0] });
  assert.equal(left.status, 'error');
  assert.equal(left.errorCode, 'MISSING_LABEL');
  assert.equal(left.missingAssets, 2);
  assert.equal(left.missingLabels, 1);
  assert.deepEqual(
    left.issues.map(({ line }) => line),
    [8, 9, 10, 11],
  );
  assert.deepEqual(left.labels, [
    { file: 'Start', path: 'script/Start.TXT', line: 7, label: 'LEFT', via: 'jump' },
  ]);
  const right = simulateBranch(project, { choices: [1] });
  assert.equal(right.status, 'ended');
  assert.equal(right.valid, true);
  assert.deepEqual(right.issues, []);
  assert.deepEqual(
    right.decisions.map(({ choice, text, fsel }) => [choice, text, fsel]),
    [[1, '向右', 1]],
  );
  assert.deepEqual(
    right.labels.map(({ label }) => label),
    ['RIGHT'],
  );
  assert.equal(simulateBranch(project, {}).status, 'choice');
  assert.equal(simulateBranch(project, { choices: [0], steps: 1 }).status, 'limit');
  assert.throws(() => simulateBranch(project, { choices: [2] }), { code: 'INVALID_CHOICE' });
});

test('branch replay uses the seed and preserves each reached label in order', (t) => {
  const { at, open } = fixture(t);
  fs.writeFileSync(
    at('script', 'Start.TXT'),
    [
      '#rand SROUTE,0,9',
      '#label AGAIN',
      '#say 记录',
      '#add SLOOPS,1',
      '#if SLOOPS<2,goto AGAIN',
      '#if SROUTE>=5,goto HIGH',
      '#goto LOW',
      '#label HIGH',
      '#say 高',
      '#goto END',
      '#label LOW',
      '#say 低',
      '#label END',
    ].join('\n'),
  );
  const project = open();
  const low = simulateBranch(project, { seed: 0 });
  const high = simulateBranch(project, { seed: 1000 });
  assert.deepEqual(low, simulateBranch(project, { seed: 0 }));
  assert.deepEqual(
    low.labels.map(({ label, via }) => [label, via]),
    [
      ['AGAIN', 'fallthrough'],
      ['AGAIN', 'jump'],
      ['LOW', 'jump'],
      ['END', 'fallthrough'],
    ],
  );
  assert.deepEqual(
    high.labels.map(({ label }) => label),
    ['AGAIN', 'AGAIN', 'HIGH', 'END'],
  );
});

test('script search uses exact speaker/label, case-insensitive commands, and stable pagination', (t) => {
  const { at, open } = fixture(t);
  fs.writeFileSync(
    at('script', 'Start.TXT'),
    [
      '#label A',
      '#if FSEL=1,goto A',
      '#goto a',
      '#say 凛,出发',
      '#sel 2',
      '#say 凛,不是台词',
      '#goto A',
      '#say 凛,告别',
      '#album photos',
    ].join('\r\n'),
  );
  fs.writeFileSync(at('script', 'next.txt'), '#say 凛,再见\n; #say 凛,注释');
  fs.writeFileSync(at('script', 'photos.txt'), '#say 凛,不是台词');
  const project = open();
  const locations = (result) =>
    result.items.map(({ path, line, labelRole }) => [path, line, labelRole]);
  const a = searchScript(project, { script: 'START.txt', label: 'A' });
  assert.deepEqual(locations(a), [
    ['script/Start.TXT', 1, 'definition'],
    ['script/Start.TXT', 2, 'conditional_jump'],
  ]);
  assert.deepEqual(locations(searchScript(project, { label: 'a' })), [
    ['script/Start.TXT', 3, 'jump'],
  ]);
  const first = searchScript(project, { command: '#SAY', speaker: '凛', limit: 1 });
  assert.equal(first.total, 3);
  assert.equal(first.nextOffset, 1);
  const rest = searchScript(project, { command: '#SAY', speaker: '凛', offset: first.nextOffset });
  assert.equal(rest.nextOffset, null);
  assert.deepEqual(
    new Set([...first.items, ...rest.items].map(({ path, line }) => path + ':' + line)),
    new Set(['script/Start.TXT:4', 'script/Start.TXT:8', 'script/next.txt:1']),
  );
  assert.throws(() => searchScript(project, {}), { code: 'INVALID_ARGUMENT' });
});
