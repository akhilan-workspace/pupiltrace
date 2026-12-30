'use strict';
/* Put a "## ..." section into RESULTS.md, replacing an older copy of the same section instead of appending a duplicate. */
const fs = require('fs'), path = require('path');
module.exports = function upsert(md) {
  const file = path.join(__dirname, 'RESULTS.md'), head = md.trim().split('\n')[0].trim();
  let s = fs.readFileSync(file, 'utf8'); const i = s.indexOf('\n' + head + '\n');
  if (i < 0) { fs.appendFileSync(file, md); return; }
  let j = s.indexOf('\n## ', i + 1); if (j < 0) j = s.length;
  s = s.slice(0, i) + '\n' + md.trim() + '\n' + s.slice(j); fs.writeFileSync(file, s);
};
