'use strict';

// Credit the bundled translation separately from the studio software.
const credits = {
  title: 'Eden樂園',
  original: 'Project EDEN 制作委员会',
  copyright: '©Team Eye Mask 2005',
  translation: '简体中文汉化 ©2025',
  release: '乐园-EDEN 汉化发布【PC/PSP】 · 画外之音-旁白 · 2025年3月23日',
  roles: [
    ['程序', '无事忙、冬寂'],
    [
      '翻译',
      '无事忙、镜子、咕子、寄河景、白钟沙罗、カロモリモキナエ、NNyarlathotep、威严、Apathie、理理',
    ],
    ['校对', '无事忙、镜子、NNyarlathotep、白钟沙罗、Ki!、威严、bluebell'],
    [
      '特别鸣谢',
      '云汉化平台 Paratranz、CrystalTile2、IDA Pro、OllyDebug、WinHex、python、ppsspp、PBP Unpacker',
    ],
  ],
  notice: '汉化补丁免费提供，仅供日语学习交流，禁止商用。转载时请保留完整的补丁文件和制作声明。',
  sources: [
    ['发布视频', 'https://www.bilibili.com/video/BV1QRokYsENQ/'],
    ['发布专栏', 'https://www.bilibili.com/opus/1047527443914555399'],
    ['ParaTranz 项目', 'https://paratranz.cn/projects/13773'],
  ],
};
credits.author = credits.copyright + ' · 汉化 ©2025';
const lines = [
  credits.title + ' · ' + credits.copyright,
  '原作：' + credits.original,
  '乐园-EDEN 汉化成员 · ' + credits.translation,
  ...credits.roles.map((row) => row.join('：')),
  credits.notice,
  credits.release,
  ...credits.sources.map((row) => row.join('：')),
];

// Match renamed copies and older templates without relying on the game title.
function matches(doc) {
  return Object.values(doc.scripts || {}).some(
    (script) =>
      script.includes('; 乐园-EDEN 汉化成员') && script.includes('Project EDEN 制作委员会'),
  );
}

module.exports = { credits, matches, lines };
