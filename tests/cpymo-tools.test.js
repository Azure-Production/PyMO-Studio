'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Project = require('../studio/project');
const { runTool } = require('../studio/cpymo-tools');
const { listPak } = require('../studio/pak');

const exe = path.resolve(__dirname, '../vendor-cpymo/cpymo-tool.exe');
const bundled = path.resolve(__dirname, '../release-ffmpeg/bin/ffmpeg.exe');
const ffmpeg = fs.existsSync(bundled) ? bundled : process.env.PYMO_FFMPEG;
const win = { skip: process.platform !== 'win32' };

function fixture(t) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'pymo 工具 & QA-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true, maxRetries: 3 }));
  const project = Project.create(parent, '中文测试工程');
  const doc = {
    config: { ...project.config, gameauthor: '工作室' },
    scripts: { ...project.scripts },
  };
  return { exe, ffmpeg, parent, project, doc };
}

test('CPyMO rejects unsupported targets and unsafe asset fields before requiring native tools', async (t) => {
  const opts = { ...fixture(t), exe: undefined, ffmpeg: undefined };
  await assert.rejects(runTool({ ...opts, action: 'foo' }), /转换目标/);
  for (const line of [
    '#change ../outside',
    '#bgm music%TEST%',
    '#vo a"b',
    '#chara 0,../face,50,1,0',
    '#bg ' + 'a'.repeat(32),
    '#select_imgs 999999999,x,0,0,1',
  ]) {
    opts.doc.scripts.start = '#say 甲,这段文字 100% 正确。\n' + line;
    await assert.rejects(runTool({ ...opts, action: 'psp' }), /文件名|选项数量/);
  }
  assert.deepEqual(fs.readdirSync(opts.parent), ['中文测试工程']);
});

test('CPyMO validates Windows executables and rejects output inside the source', win, async (t) => {
  const opts = { ...fixture(t), ffmpeg: undefined };
  await assert.rejects(
    runTool({ ...opts, exe: process.execPath, action: 'strip' }),
    /cpymo-tool\.exe/,
  );
  await assert.rejects(
    runTool({ ...opts, ffmpeg: process.execPath, action: 'strip' }),
    /ffmpeg\.exe/,
  );
  await assert.rejects(
    runTool({ ...opts, parent: opts.project.root, action: 'strip' }),
    /原工程之外/,
  );
  assert.deepEqual(fs.readdirSync(opts.parent), ['中文测试工程']);
});

test(
  'CPyMO native strip uses in-memory edits, drops unused files and cleans failed staging',
  win,
  async (t) => {
    const opts = fixture(t);
    const { project, doc, parent } = opts;
    doc.scripts.start = '#bg canvas,BG_NOFADE,0\n#say 甲,尚未保存的对白 100%！\n';
    const first = await runTool({ ...opts, action: 'strip' });
    const result = Project.open(first.path);
    assert.equal(result.scripts.start, doc.scripts.start);
    assert.equal(result.config.gameauthor, '工作室');
    assert.equal(result.scripts.epilogue, undefined);
    assert(!fs.existsSync(path.join(first.path, 'chara/guide.png')));
    assert.equal(Project.open(project.root).scripts.start, project.scripts.start);
    const second = await runTool({ ...opts, action: 'strip' });
    assert.notEqual(first.path, second.path);
    doc.scripts.start = '#change missing\n';
    await assert.rejects(runTool({ ...opts, action: 'strip' }), /CPyMO 工具执行失败/);
    assert.equal(fs.readdirSync(parent).length, 3);
  },
);

test(
  'CPyMO strip keeps conditional assets and chapters without changing the actual script',
  win,
  async (t) => {
    const opts = fixture(t);
    opts.doc.scripts.start = '#if F1=1,bg canvas,BG_NOFADE,0\n#if F1=0,change epilogue\n';
    opts.doc.scripts.epilogue = '#say 结尾\n';
    const output = await runTool({ ...opts, action: 'strip' });
    const game = Project.open(output.path);
    assert.deepEqual({ ...game.scripts }, opts.doc.scripts);
    assert(fs.existsSync(path.join(output.path, 'bg/canvas.png')));
  },
);

test(
  'CPyMO native conversion reopens in Studio and preserves Symbian masks in PAK',
  win,
  async (t) => {
    const opts = fixture(t);
    const desktop = await runTool({ ...opts, action: 'pymo' });
    const opened = Project.open(desktop.path);
    assert.equal(opened.config.imagesize, '800,450');
    assert.equal(opened.config.charamaskformat, '.png');
    assert.equal(opened.config.gameauthor, '工作室');
    assert(fs.existsSync(path.join(desktop.path, 'bg/canvas.jpg')));
    const symbian = await runTool({ ...opts, action: 's60v3', pack: true });
    assert.equal(Project.open(symbian.path).config.platform, 's60v3');
    const entries = listPak(path.join(symbian.path, 'chara/chara.pak'));
    assert.deepEqual(entries.map((x) => x.name.toLowerCase()).sort(), ['guide', 'guide_mask']);
    assert(fs.statSync(path.join(symbian.path, 'system/message_mask.png')).size > 0);
  },
);

test(
  'CPyMO native album rebuilds only the exported cache and validates the album list',
  win,
  async (t) => {
    const opts = fixture(t);
    opts.doc.scripts.start += '\n#album\n';
    await assert.rejects(runTool({ ...opts, action: 'album' }), /相册清单不存在/);
    opts.doc.scripts.album_list = '1,1,合影,canvas\n';
    const cache = 'system/albumbg_0.png';
    fs.writeFileSync(path.join(opts.project.root, cache), 'old');
    const output = await runTool({ ...opts, action: 'album' });
    assert.equal(fs.readFileSync(path.join(opts.project.root, cache), 'utf8'), 'old');
    assert.equal(fs.readFileSync(path.join(output.path, cache)).subarray(1, 4).toString(), 'PNG');
  },
);
