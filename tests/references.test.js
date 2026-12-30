'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { build, blockReason } = require('../studio/references');

const make = (folder, name) => ({ folder, name, file: name + '.png' });
const location = (entry) => entry.rows.map((row) => [row.file, row.line, row.role]);

test('交叉引用：同名标签按脚本和大小写隔离；说话人跨文件，跳过选项和注释', () => {
  const scripts = {
    start:
      '\ufeff#label A\r\n#if FSEL=1,goto A\r\n#goto a\r\n#say 凛,再见\r\n#sel 2\r\n#say 凛,不是对白\r\n#goto A',
    next: '; #say 凛,注释\n#goto A\n#label A\n#say 凛,早上好\n#say 凛\n#say ,没有说话人',
  };
  const { labels, speakers } = build({ scripts });
  assert.equal(labels.size, 3);
  assert.deepEqual(location(labels.get('start\0A')), [
    ['start', 1, '定义'],
    ['start', 2, '条件跳转'],
  ]);
  assert.deepEqual(location(labels.get('start\0a')), [['start', 3, '跳转']]);
  assert.deepEqual(location(labels.get('next\0A')), [
    ['next', 2, '跳转'],
    ['next', 3, '定义'],
  ]);
  assert.deepEqual([...speakers.keys()], ['凛']);
  assert.deepEqual(location(speakers.get('凛')), [
    ['start', 4, '对白'],
    ['next', 4, '对白'],
  ]);
});

test('交叉引用：按指令读取素材参数，不把文本、编号、NULL 或重复参数当成新引用行', () => {
  const scripts = {
    start: [
      '#bg Rain,fade,20',
      '#chara 0,RAIN,50,1,1,rain,20,2,10',
      '#chara_y 5,2,b,50,0,1,3,NULL,50,0,2,100',
      '#chara_scroll 5,0,b,0,0,50,0,0,1,500',
      '#say Rain,RAIN',
      '#se rain,0',
      '#vo rain',
      '#bgm rain,1',
      '#movie rain',
      '#sel 1,mark',
      '#bg rain',
      '#select_imgs 2,go,30,30,1,stay,30,55,1,0',
      '#textbox msg,who',
      '#scroll rain,0,0,20,0,1400',
    ].join('\n'),
  };
  const { media } = build({ scripts });
  assert.deepEqual(location(media.get('bg/rain')), [
    ['start', 1, '#bg'],
    ['start', 14, '#scroll'],
  ]);
  assert.deepEqual(location(media.get('chara/rain')), [['start', 2, '#chara']]);
  assert.deepEqual(location(media.get('chara/b')), [
    ['start', 3, '#chara_y'],
    ['start', 4, '#chara_scroll'],
  ]);
  for (const key of [
    'system/mark0',
    'system/mark3',
    'system/go',
    'system/stay',
    'system/msg',
    'system/who',
    'system/fade',
    'bgm/rain',
    'se/rain',
    'video/rain',
    'voice/rain',
  ]) {
    assert.equal(media.get(key)?.rows.length, 1, key);
  }
  assert.equal(media.has('chara/null'), false);
  assert.equal(media.size, 16);
});

test('交叉引用：改名/删除前复查当前编辑稿、鉴赏列表、PAK 及默认素材', () => {
  const photo = make('bg', 'coast'),
    tune = make('bgm', 'dawn');
  const project = {
    scripts: { start: '#album photos\n#music', photos: '1,Coast,海岸', music_list: 'DAWN,黎明' },
    assets: [photo, tune],
  };
  assert.match(blockReason(project, photo), /1 行引用/);
  assert.match(blockReason(project, tune), /1 行引用/);
  project.scripts.photos = '; 1,Coast,海岸';
  assert.equal(blockReason(project, photo), '');
  project.scripts.start += '\n#bg coast.png';
  assert.match(blockReason(project, photo), /1 行引用/);
  assert.match(blockReason(project, make('system', 'message')), /默认/);
  assert.match(blockReason(project, { ...photo, packed: true }), /PAK/);
  assert.match(blockReason({ ...project, readOnly: true }, photo), /只读/);
});
