'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path').posix;
const { createMedia } = require('../studio/renpy-media');
const Engine = require('../studio/engine');

function run(source, paths = []) {
  const script = [],
    assets = [],
    issues = [];
  const media = createMedia({
    files: paths.map((rel) => ({
      rel,
      base: path.parse(rel).name,
      ext: path.extname(rel).slice(1),
    })),
    emit: (s) => script.push(s),
    report: (m) => issues.push(m),
    asset(source, folder, meta = {}) {
      const name = path.parse(source).name.replace(/ /g, '_');
      assets.push({ source, folder, name, ...meta });
      return name;
    },
  });
  const lines = source
    .split('\n')
    .map((v) => v.trim())
    .filter((s) => s && !media.define(s));
  for (const [i, line] of lines.entries()) assert.ok(media.run(line, lines[i + 1]), line);
  const text = script.join('\n');
  const errors = Engine.check({ start: text }, { startscript: 'start' }, assets).filter(
    (x) => x.level === 'error',
  );
  assert.deepEqual(errors, []);
  return {
    script,
    assets,
    issues,
    preview: Engine.create({ start: text }, { startscript: 'start' }),
  };
}

test('Ren’Py image names, explicit overrides and attribute changes use one stage slot', () => {
  const r = run(
    [
      'scene bg room',
      'with dissolve',
      'show lily happy at right zorder 3',
      'show lily thinking with Dissolve(.2)',
      'show lily as twin at left',
      'pause',
      'hide lily with dissolve',
      'pause',
      'image bg room = "places/Hall.jpg"',
      'image lily = "art/lily.png"',
    ].join('\n'),
    ['images/bg room.png', 'images/sprites/lily red happy.png', 'images/lily thinking.webp'],
  );
  assert.deepEqual(r.issues, []);
  assert.equal(r.script[0], '#bg Hall,BG_ALPHA,500');
  assert.equal(r.assets[1].source, 'images/sprites/lily red happy.png');
  const frame = r.preview.next();
  assert.deepEqual(
    frame.chars.map((c) => [c.name, c.mode, c.x, c.layer]),
    [
      ['lily', 4, 0, 0],
      ['lily_thinking', 6, 0, 3],
    ],
  );
  assert.deepEqual(
    r.preview.next().chars.map((c) => c.name),
    ['lily'],
  );
});

test('Ren’Py audio directory fallback, aliases, loops, voice and waits', () => {
  const r = run(
    [
      'define audio.intro = "theme track.ogg"',
      'play music intro noloop',
      'play sound audio.click loop',
      'voice "voice/语音.ogg"',
      'pause .75',
      'stop sound',
      'stop music',
      '$ renpy.pause(1.5)',
      '$ renpy.movie_cutscene("intro.webm")',
    ].join('\n'),
    ['audio/theme track.ogg', 'audio/sfx/click.wav', 'audio/voice/语音.ogg', 'movies/intro.webm'],
  );
  assert.deepEqual(r.issues, []);
  assert.deepEqual(
    r.assets.map((v) => v.source),
    ['audio/theme track.ogg', 'audio/sfx/click.wav', 'audio/voice/语音.ogg', 'movies/intro.webm'],
  );
  assert.deepEqual(r.script, [
    '#bgm theme_track,0',
    '#se click,1',
    '#vo 语音',
    '#wait 750',
    '#se_stop',
    '#bgm_stop',
    '#wait 1500',
    '#movie intro',
  ]);
});

test('Ren’Py solid colors, custom fade, Position and clearing the stage', () => {
  const r = run(
    [
      'image sky = Solid("#abc")',
      'define dawn = Fade(0.5, 0, .25)',
      'scene sky with dawn',
      'show e at Position(xpos=320, ypos=0.75)',
      'pause',
      'scene',
      'pause',
    ].join('\n'),
  );
  assert.deepEqual(r.issues, []);
  assert.equal(r.assets[0].color, '#aabbcc');
  assert.equal(r.script[0], '#bg color_aabbcc,BG_FADE,750');
  assert.equal(r.assets[2].color, '#000000');
  const [actor] = r.preview.next().chars;
  assert.deepEqual([actor.x, actor.y, actor.mode], [25, 25, 5]);
  assert.deepEqual(r.preview.next().chars, []);
});

test('Ren’Py dynamic expressions, ambiguous images and custom screens require review', () => {
  const r = run(
    [
      'image dynamic = some_function("foo")',
      'show dynamic',
      'show screen inventory',
      'show alex',
      'show best',
      'play music choose_track()',
      'voice "[name].ogg"',
      '$ renpy.movie_cutscene("file" + ext)',
      'play sound "click" + ext',
    ].join('\n'),
    ['images/alex red.png', 'images/alex blue.png', 'images/best.png', 'images/more/best.jpg'],
  );
  assert.deepEqual(r.script, []);
  assert.deepEqual(r.assets, []);
  assert.equal(r.issues.length, 8);
});
