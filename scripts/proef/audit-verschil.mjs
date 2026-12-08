import { readFileSync } from 'node:fs';
const audits = JSON.parse(readFileSync('audit.json', 'utf8'));
const byPath = new Map();
for (const entry of audits) {
  const arms = byPath.get(entry.path) ?? {};
  arms[entry.arm === 'main' ? 'main' : 'head'] = entry.functions;
  byPath.set(entry.path, arms);
}
for (const [path, { head = {}, main = {} }] of byPath) {
  const names = [...new Set([...Object.keys(head), ...Object.keys(main)])].sort();
  const changed = names.filter(name => head[name] && main[name] && head[name].sha256 !== main[name].sha256);
  const onlyHead = names.filter(name => head[name] && !main[name]);
  const onlyMain = names.filter(name => !head[name] && main[name]);
  console.log('AUDITDIFF ' + JSON.stringify({ path, head: Object.keys(head).length, main: Object.keys(main).length, changed, onlyHead, onlyMain }));
}
