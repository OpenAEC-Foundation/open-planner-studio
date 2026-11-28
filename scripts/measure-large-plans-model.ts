import { readFileSync } from 'node:fs';
import { ifcGuid128 } from '@/services/ifc/ifcWriter';

export function stepModel(plan: string, megabytes: number): { parts: string[]; project: string } {
  const template = readFileSync('tests/fixtures/ifc-foreign/model-ifc4x3.ifc', 'utf8').split('\n');
  const rows = template.filter(line => /^#\d+=/.test(line));
  const project = /^#(\d+)=IFCPROJECT\(.*?,\(#(\d+)\),#\d+\);$/m.exec(plan);
  if (!project) throw new Error('IFCPROJECT of geometriecontext ontbreekt');
  const offset = 10_000_000;
  if ([...plan.matchAll(/^#(\d+)=/gm)].some(match => Number(match[1]) >= offset)) throw new Error('STEP-nummers overlappen');
  const remap = (line: string, map: (id: number) => number) => line.replace(/#(\d+)/g, (_, id: string) => '#' + map(Number(id)));
  const shared = rows.filter(line => {
    const id = Number(line.slice(1, line.indexOf('=')));
    return id <= 5 || (id >= 11 && id <= 20) || id === 24 || id === 23 || id === 25 || id === 26;
  }).map(line => remap(line, id => id === 6 ? Number(project[1]) : offset + id));
  const detail = rows.filter(line => Number(line.slice(1, line.indexOf('='))) >= 29 && !line.startsWith('#48='));
  const parts = [shared.join('\n') + '\n'];
  let bytes = Buffer.byteLength(parts[0]);
  let room = 0;
  while (bytes < megabytes * 1e6) {
    const floor = Math.floor(room / 32);
    const base = offset + 100 + room * 100;
    const level = base - (room % 32) * 100 + 22;
    const gu = (id: number) => ifcGuid128('meetgebouw-' + room + '-' + id);
    const batch: string[] = [];
    if (room % 32 === 0) {
      batch.push(`#${level}=IFCBUILDINGSTOREY('${gu(22)}',#${offset + 5},'Verdieping ${floor}',$,$,$,$,$,.ELEMENT.,${3 * floor}.);`,
        `#${base + 28}=IFCRELAGGREGATES('${gu(28)}',#${offset + 5},$,$,#${offset + 20},(#${level}));`);
    }
    for (const line of detail) {
      const id = Number(line.slice(1, line.indexOf('=')));
      let body = line.replace(/\('[\w$]{22}'/, () => "('" + gu(id) + "'")
        .replace('Wand A', 'Wand ' + room).replace("IFCWALL(", id === 61 ? "IFCSLAB(" : "IFCWALL(")
        .replace('Wand B', 'Vloer ' + room).replace(/5000\./g, '5.').replace(/4000\./g, '4.')
        .replace(/200\./g, id === 62 ? '4.' : '0.2').replace('3000.', id === 70 ? '0.25' : '3.');
      if (id === 84) body = body.replace('Pset_WallCommon', 'Pset_SlabCommon');
      if (id === 49 || id === 78) body = body.replace('0.,0.,0.', `${room % 8 * 5}.,${Math.floor(room % 32 / 8) * 4}.,${floor * 3}.`);
      batch.push(remap(body, ref => ref < 29 ? offset + ref : base + ref));
    }
    batch.push(`#${base + 48}=IFCRELCONTAINEDINSPATIALSTRUCTURE('${gu(48)}',#${base + 47},$,$,(#${base + 30},#${base + 61}),#${level});`);
    const block = batch.join('\n') + '\n';
    parts.push(block);
    bytes += Buffer.byteLength(block);
    room++;
  }
  return { parts, project: plan.replace(project[0], project[0].replace(`(#${project[2]})`, `(#${project[2]},#${offset + 15})`)) };
}

export function ifcxModel(megabytes: number): string {
  const fixture = JSON.parse(readFileSync('tests/fixtures/ifcx/vreemd/muur.ifcx', 'utf8'));
  const [project, building] = fixture.data;
  building.children = {};
  const parts = [];
  let bytes = 0;
  for (let floor = 0; bytes < megabytes * 1e6; floor++) {
    const path = 'Gebouw/Verdieping-' + floor;
    building.children['Verdieping-' + floor] = path;
    const children: Record<string, string> = {};
    for (let k = 0; k < 64; k++) {
      const slab = k % 2 === 1;
      const name = (slab ? 'Vloer-' : 'Wand-') + k;
      const target = path + '/' + name;
      children[name] = target;
      const x = Math.floor(k / 2) % 8 * 5, y = Math.floor(k / 16) * 4, z = floor * 3;
      const width = slab ? 5 : 4, depth = slab ? 4 : 0.2, height = slab ? 0.25 : 3;
      const points = [z, z + height].flatMap(h => [[x,y,h],[x+width,y,h],[x+width,y+depth,h],[x,y+depth,h]]);
      const part = JSON.stringify({ path: target, attributes: {
        'bsi::ifc::class': { code: slab ? 'IfcSlab' : 'IfcWall' }, 'bsi::ifc::prop::Name': name,
        'bsi::ifc::prop::IsExternal': !slab, 'bsi::ifc::prop::Reference': target,
        'usd::usdgeom::mesh': { points, faceVertexCounts: [4,4,4,4,4,4],
          faceVertexIndices: [3,2,1,0,4,5,6,7,0,1,5,4,1,2,6,5,2,3,7,6,3,0,4,7] },
      } });
      parts.push(part);
      bytes += Buffer.byteLength(part) + 1;
    }
    const level = JSON.stringify({ path, children, attributes: { 'bsi::ifc::class': { code: 'IfcBuildingStorey' } } });
    parts.push(level);
    bytes += Buffer.byteLength(level) + 1;
  }
  return JSON.stringify({ ...fixture, data: [project, building] }).slice(0, -2) + ',' + parts.join(',') + ']}';
}
