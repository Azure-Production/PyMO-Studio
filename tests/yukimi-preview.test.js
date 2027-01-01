'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Y = require('../studio/yukimi');
const nativeCompiler = process.platform === 'darwin' && process.env.PYMO_YKMC;
if (nativeCompiler) {
  assert(path.isAbsolute(nativeCompiler), 'PYMO_YKMC must be an absolute executable path');
  assert(fs.existsSync(nativeCompiler), 'PYMO_YKMC must exist');
  assert(fs.statSync(nativeCompiler).isFile(), 'PYMO_YKMC must be a file');
  fs.accessSync(nativeCompiler, fs.constants.X_OK);
}
const compilerTest = { skip: !((process.platform === 'win32' && process.arch === 'x64') || nativeCompiler) };

test(
  'Live source map follows macros, repeated menus and reordered conditional arms',
  compilerTest,
  async (t) => {
    const root = fs.mkdtempSync(path.join(__dirname, 'ykm-preview-'));
    t.after(() => fs.rmdirSync(root)); // compiler must have cleaned all temporary files
    const source = [
      '- scene "story"',
      '@bg "snow"',
      '# 一段注释',
      '@if FSEL eq 1',
      '@chara 1 "left"',
      '@elif FSEL eq 2',
      '@chara 1 "right"',
      '@else',
      '@chara 1 "middle"',
      '@endif',
      '第一句。',
      '@select_text "一"',
      '@select_text "二"',
      '@select_text_do 0 0 90 90',
      '@select_text "三"',
      '@select_text "四"',
      '@select_text_do 0 0 90 90',
      '@change "end"',
    ].join('\n');
    const project = {
      root,
      projectType: 'cpymo',
      scripts: { story: source },
      config: { startscript: 'story', imagesize: '1280,720', gametitle: '雪' },
    };
    const { text, map } = await Y.previewSource('story', source, root);
    const ordinary = await Y.compileScripts(project, project, root);
    assert.equal(text, ordinary.story);
    const rows = text.split('\n');
    const lineFor = (value) => map[rows.findIndex((row) => row.includes(value)) + 1];
    assert.deepEqual(
      ['#bg snow', 'left', 'right', 'middle', '#say 第', '一,二', '三,四', '#change end'].map(
        lineFor,
      ),
      [2, 5, 7, 9, 11, 14, 17, 18],
    );
    await assert.rejects(
      Y.previewSource('story', '- scene "story"\n@no_such_call', root),
      (error) => error.issues[0].line === 2,
    );
    await assert.rejects(Y.previewSource('../bad', source, root), /名称/);
  },
);
