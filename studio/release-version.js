'use strict';

function parseReleaseVersion(version) {
  const match = /^((0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*))(?:\+(\d{6}))?$/.exec(version);
  if (!match || match.slice(2, 5).some((part) => Number(part) > 65534)) {
    throw new Error('Unsupported release version: ' + version);
  }
  const [, core, major, minor, patch, build] = match;
  const label = build && patch === '0' ? major + '.' + minor : core;
  return {
    version,
    windows: core + '.0',
    display: build ? label + '（' + build + '）' : label,
    artifact: build ? label + '-' + build : label,
  };
}

module.exports = { ...parseReleaseVersion(require('./package.json').version), parseReleaseVersion };
