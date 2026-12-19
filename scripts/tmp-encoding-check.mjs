import fs from 'node:fs';
const s = fs.readFileSync('index.html', 'utf8');
console.log('BOM', s.charCodeAt(0).toString(16));
console.log('mojibake', (s.match(/\u00e2\u20ac\u201d/g) || []).length);
console.log('emdash', (s.match(/\u2014/g) || []).length);
