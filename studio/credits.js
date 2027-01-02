'use strict';
function addStudioCredits(host) {
  for (const text of [
    'PyMO © 2011 chen_xin_ming',
    'CPyMO © 2020 Seng-Jik 许兴逸 · 基于 PyMO 的 C 语言重构版',
    'PyMO Studio © 2026–2027 Azure Production By KonataLover',
  ]) {
    const line = document.createElement('div');
    const split = text.startsWith('CPyMO') ? ' · ' : ' Azure Production';
    const at = text.indexOf(split);
    if (at < 0) line.textContent = text;
    else {
      const tail = document.createElement('span');
      tail.textContent = text.slice(at);
      line.append(text.slice(0, at), tail);
    }
    host.append(line);
  }
  return host;
}
