'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Pymo = require('../studio/engine');
const Project = require('../studio/project');
const Pak = require('../studio/pak');
const { publish } = require('../studio/publish');
const References = require('../studio/references');

function fixture(t) {
  const base = fs.realpathSync(__dirname);
  const dir = fs.mkdtempSync(path.join(base, 'cpymo-compat-'));
  t.after(() => {
    const source = fs.realpathSync(dir);
    if (path.dirname(source) === base && /^cpymo-compat-\w{6}$/.test(path.basename(source)))
      fs.rmSync(source, { recursive: true, force: true });
  });
  return dir;
}

test('CPyMO conditions execute inline only when true and share the ordinary resource checks', () => {
  const scripts = {
    start: [
      '#set F1,-5',
      '#if F1<-1,add F1,3',
      '#if F1=-2,bg 雨,BG_ALPHA,BG_FAST',
      '#if F1=0,change end',
      '#if -2=F1,say 旅人,听见了吗？',
      '#if F1!=0,call end',
      '#say 回来',
    ].join('\n'),
    end: '#bg 雨,,BG_VERYSLOW\n#say 雨声\n#ret',
  };
  const assets = [{ folder: 'bg', name: '雨', file: '雨.png' }];
  assert.deepEqual(Pymo.check(scripts, {}, assets), []);
  const refs = References.build({ scripts, assets }).media.get('bg/雨');
  assert.deepEqual(
    refs.rows.map((r) => r.line),
    [3, 1],
  );
  const player = Pymo.create(scripts);
  const a = player.next();
  assert.equal(a.text, '听见了吗？');
  assert.equal(a.vars.F1, -2);
  assert.deepEqual(a.events[0].args, ['雨', 'BG_ALPHA', '175']);
  const b = player.next();
  assert.equal(b.text, '雨声');
  assert.deepEqual(b.events[0].args, ['雨', 'BG_ALPHA', '1000']);
  assert.equal(player.next().text, '回来');
  const issues = Pymo.check(
    { start: '#if F1=1,bg 未知\n#if F1=0,call lost\n#if F1=0,add A,1.2\n#if F1=1,goto 不存在' },
    {},
    [],
  );
  assert.deepEqual(
    issues.map((i) => [i.line, i.code]),
    [
      [1, 'MISSING_ASSET'],
      [2, 'MISSING_SCRIPT'],
      [3, 'INVALID_COMMAND_ARGUMENTS'],
      [4, 'MISSING_LABEL'],
    ],
  );
});

test('CPyMO optional command arguments default to bottom-centre and clear animation', () => {
  const scripts = {
    start:
      '#bg yard,BG_ALPHA\n#chara 1,guide,10,2,200\n#chara_pos 1,30,10\n#anime_on 3,rain,10,10,300,1\n#anime_off\n#waitkey',
  };
  assert.deepEqual(Pymo.check(scripts), []);
  const frame = Pymo.create(scripts).next();
  assert.equal(frame.animation, null);
  assert.deepEqual(frame.chars[0], { id: '1', name: 'guide', x: 30, y: 10, mode: 5, layer: 2 });
});

test('CPyMO converter gameconfig accepts dot-only mask and optional leading dots without allowing paths', () => {
  const c = Project.parseConfig(
    '; 说明\nbgformat,jpg\nseformat,.ogg\ncharamaskformat,.\nvoiceformat,mp3\n',
  );
  assert.deepEqual(
    { ...c },
    { bgformat: '.jpg', seformat: '.ogg', charamaskformat: '.png', voiceformat: '.mp3' },
  );
  assert.throws(
    () =>
      Project.validateConfig({ ...Project.defaults, ...Project.parseConfig('charaformat,../png') }),
    /工程参数无效/,
  );
});

test('UTF-8 CPyMO PAK names survive IPC and mixed JPEG + PNG masks survive extraction and repacking', async (t) => {
  const parent = fixture(t),
    root = path.join(parent, 'game');
  fs.mkdirSync(path.join(root, 'script'), { recursive: true });
  fs.mkdirSync(path.join(root, 'chara'));
  fs.writeFileSync(
    path.join(root, 'gameconfig.txt'),
    'charaformat,jpg\ncharamaskformat,png\nstartscript,startup',
  );
  fs.writeFileSync(path.join(root, 'script/startup.txt'), '#chara 1,向导,50,1,100\n#say 好');
  const file = path.join(root, 'chara/chara.pak');
  const buffer = Buffer.alloc(86);
  buffer.writeUInt32LE(2);
  for (const [i, name] of ['向导', '向导_mask'].entries()) {
    buffer.write(name, 4 + i * 40, 'utf8');
    buffer.writeUInt32LE(84 + i, 36 + i * 40);
    buffer.writeUInt32LE(1, 40 + i * 40);
    buffer[84 + i] = 50 + i;
  }
  fs.writeFileSync(file, buffer);
  assert.equal(Pak.readEntry(file, { ...Pak.listPak(file)[1] })[0], 51);
  const project = Project.open(root);
  assert.deepEqual(
    project.assets.map((a) => a.file),
    ['向导.jpg', '向导_mask.png'],
  );
  assert.deepEqual(Pymo.check(project.scripts, project.config, project.assets), []);
  const copy = await publish({ parent, project, doc: Project.view(project), kind: 'copy' });
  assert.equal(fs.readFileSync(path.join(copy.path, 'chara/向导_mask.png'))[0], 51);
  const rebuilt = await publish({ parent, project, doc: Project.view(project), kind: 'pak' });
  assert.deepEqual(
    Project.open(rebuilt.path).assets.map((a) => a.file),
    ['向导.jpg', '向导_MASK.png'],
  );
});
