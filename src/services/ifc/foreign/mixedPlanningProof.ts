import { readIndexedIfcEntity } from '../ifcReader';
import { inSchemaLayout, relationRoles, slotTableNamed } from '../ifcSlotTables';
import type { WriteIFCInput, WriterMergeIds } from '../ifcWriter';
import { hasOwnOrigin, type Classification } from './classify';
import type { IfcSource } from './ifcSource';
import { changedScopes, slotFieldChanged, slotHasFields } from './lossCheck';
import { stepSlotRewrite } from './mergeTaskNameSlots';
import { foreignMemberBindings, psetOwners } from './mergeValidation';
import { mappedChunks } from './sourceSlots';
import { sourceEntity, sourceSlotArgs } from './sourceSlotWrite';
import type { StepIndex } from './stepScanner';

type SlotTokens = ReadonlyMap<number, { readonly stored: string; readonly projected: string; readonly constant: boolean }>;

interface MixedSlotRow {
  readonly entity: string;
  readonly projectedEntity: string;
  readonly arity: number;
  readonly object: string;
  readonly slots: SlotTokens;
}

interface MixedMemberRow {
  readonly arg: number;
  readonly type: string;
  readonly tokens: readonly string[];
}

interface ForeignOnlySet {
  readonly relation: number;
  readonly owner: number;
  readonly name: string;
}

export interface MixedPlanningProof {
  readonly slots: ReadonlyMap<number, MixedSlotRow>;
  readonly lists: ReadonlyMap<number, MixedMemberRow>;
  readonly members: ReadonlyMap<string, ReadonlyMap<string, number>>;
  readonly foreignOnlySets: ReadonlyMap<number, ForeignOnlySet>;
  readonly copiedScheduleControls: ReadonlyMap<number, readonly number[]>;
  readonly copiedCalendarControls: ReadonlyMap<number, readonly number[]>;
}

export function copiedMixedRowIds(proof: MixedPlanningProof): Set<number> {
  return new Set([...proof.foreignOnlySets].flatMap(([set, { relation }]) => [set, relation])
    .concat([...proof.copiedScheduleControls.keys()], [...proof.copiedCalendarControls.keys()]));
}

function retainedMemberLists(index: StepIndex, classification: Classification, members: readonly number[]) {
  const lists = new Map<number, MixedMemberRow>();
  const bindings = new Map<string, ReadonlyMap<string, number>>();
  const foreignOnlySets = new Map<number, ForeignOnlySet>();
  const byParent = new Map<number, Set<number>>();
  for (const member of members) {
    if (!index.isEntity(member) || classification.classes[member] === 1) return undefined;
    const identity = index.id(member);
    const links = foreignMemberBindings(index, identity);
    if (!links.size) return undefined;
    bindings.set(identity, links);
    for (let ref = index.inStart(member); ref < index.inEnd(member); ref++) {
      const parent = index.inSource(ref);
      if (classification.classes[parent] !== 1) continue;
      const type = index.type(parent);
      if (!((type === 'IFCPROPERTYSET' && index.inArg(ref) === 4)
        || (type === 'IFCPROPERTYSETTEMPLATE' && index.inArg(ref) === 6))) return undefined;
      const selected = byParent.get(parent) ?? new Set<number>();
      selected.add(member);
      byParent.set(parent, selected);
    }
  }
  for (const [part, selected] of byParent) {
    const id = Number(index.id(part)), type = index.type(part);
    if (type === 'IFCPROPERTYSET' && psetOwners(index, part).length !== 1) return undefined;
    const arg = type === 'IFCPROPERTYSET' ? 4 : 6;
    const list = index.argTokens(part)?.[arg];
    if (!list || !/^\(#\d+(?:,#\d+)*\)$/.test(list)) return undefined;
    const items = list.slice(1, -1).split(',');
    const tokens = items.filter(token => selected.has(index.chunkOf(String(Number(token.slice(1))))));
    if (tokens.length !== selected.size) return undefined;
    lists.set(id, { arg, type, tokens });
    if (type !== 'IFCPROPERTYSET' || items.length !== tokens.length) continue;
    const ref = index.inStart(part);
    const relation = index.inSource(ref);
    const owner = index.refAt(relation, 4), name = index.name(part);
    if (index.inEnd(part) !== ref + 1 || index.inArg(ref) !== 5 || classification.classes[relation] !== 1
      || index.type(relation) !== 'IFCRELDEFINESBYPROPERTIES' || index.refsAt(relation, 4).length !== 1
      || !hasOwnOrigin(index, part) || !hasOwnOrigin(index, relation) || !name) return undefined;
    foreignOnlySets.set(id, { relation: Number(index.id(relation)), owner: Number(index.id(owner)), name });
  }
  return { lists, members: bindings, foreignOnlySets };
}

export function matchMixedPlanning(source: IfcSource, index: StepIndex, classification: Classification,
  copiedAggregates?: ReadonlyMap<number, readonly number[]>) {
  const memberProof = retainedMemberLists(index, classification, classification.foreignMembers);
  if (!memberProof) return undefined;
  const pieces = new Map(mappedChunks(index, source.sourceSlots ?? new Map()));
  if (classification.foreignOrigin.some(part => !pieces.has(part))) return undefined;
  for (const id of copiedAggregates?.keys() ?? []) pieces.delete(index.chunkOf(id));
  const copiedScheduleControls = new Map<number, readonly number[]>();
  const copiedCalendarControls = new Map<number, readonly number[]>();
  const controlled = new Set<number>();
  const defaultCalendarMembers = new Set<number>();
  const control = 'IFCRELASSIGNSTOCONTROL';
  const roles = relationRoles(control)!;
  const schedule = classification.selection.liveSchedules[0];
  const projectCalendar = source.opened && source.stepIds[`cal:${source.opened.calendar.id}`];
  const calendar = projectCalendar === undefined ? -1 : index.chunkOf(projectCalendar);
  const resources = new Set(classification.selection.resources);
  for (const part of classification.foreignOrigin) {
    if (index.type(part) !== control || !classification.inR[part]) continue;
    const relating = index.refAt(part, roles.relating);
    if (relating !== schedule && (calendar < 0 || relating !== calendar)) continue;
    const isSchedule = relating === schedule;
    if (index.refsAt(part, roles.relating).length !== 1) return undefined;
    const members = index.refsAt(part, roles.related);
    if (!members.length || members.some(member => !classification.selection.inD[member]
      || (index.type(member) !== 'IFCTASK' && (isSchedule || !resources.has(member))))) return undefined;
    const ids = members.map(member => Number(index.id(member)));
    const used = isSchedule ? controlled : defaultCalendarMembers;
    if (new Set(ids).size !== ids.length || ids.some(id => used.has(id))) return undefined;
    for (let ref = index.outStart(part); ref < index.outEnd(part); ref++) {
      const arg = index.outArg(ref);
      if (arg !== roles.related && arg !== roles.relating && classification.classes[index.outTarget(ref)] === 1) return undefined;
    }
    for (const id of ids) used.add(id);
    const copied = isSchedule ? copiedScheduleControls : copiedCalendarControls;
    copied.set(Number(index.id(part)), ids);
    pieces.delete(part);
  }
  const origin = new Set(classification.foreignOrigin);
  const objects = new Map(Object.entries(source.stepIds).map(([key, id]) => [id, key]));
  for (const [part] of pieces) {
    if (classification.classes[part] !== 1) return undefined;
    const refs = index.inStart(part);
    if (!origin.has(part) && index.inEnd(part) !== refs + 1) return undefined;
    if (index.inEnd(part) === refs + 1) {
      const owner = Number(index.id(index.inSource(refs)));
      const object = objects.get(owner);
      if (object && !objects.has(Number(index.id(part)))) objects.set(Number(index.id(part)), object);
    }
  }
  const slots = new Map<number, MixedSlotRow>();
  const proof: MixedPlanningProof = { slots, ...memberProof, copiedScheduleControls, copiedCalendarControls };
  if (!source.opened || !retainsDefaultCalendarBindings(proof, source, source.opened)) return undefined;
  const comparedLists = new Set<number>();
  return {
    proof,
    complete: () => slots.size === pieces.size && comparedLists.size === memberProof.lists.size - memberProof.foreignOnlySets.size,
    project(part: number, line: string): string | undefined {
      const id = Number(index.id(part));
      const piece = pieces.get(part), list = memberProof.lists.get(id);
      if (!piece && !list) return line;
      const output = readIndexedIfcEntity(line);
      if (!output || Number(output.id) !== id) return undefined;
      if (!piece) {
        comparedLists.add(id);
        return addRetainedMembers(output, list!);
      }
      if (list) return undefined;
      const table = slotTableNamed(piece.table);
      if (!table || !inSchemaLayout(table, output.args)) return undefined;
      const type = sourceEntity(table, piece, output.type);
      if (piece.entity !== type || index.type(part) !== type) return undefined;
      const chosen = sourceSlotArgs(table, piece, output.args, output.args, undefined,
        target => classification.classes[index.chunkOf(target)] === 1);
      const retained = new Map<number, { stored: string; projected: string; constant: boolean }>();
      for (let arg = 0; arg < chosen.length; arg++) {
        const constant = (table.slots[arg].soortVreemd ?? table.slots[arg].soort) === 'constant';
        const stored = piece.slots.get(table.slots[arg].key);
        if (stored === undefined || chosen[arg] !== stored || (!constant && chosen[arg] === output.args[arg])) continue;
        if (!stepSlotRewrite(source.bytes, index, part, arg, stored, stored)) return undefined;
        retained.set(arg, { stored, projected: output.args[arg], constant });
      }
      slots.set(id, { entity: type, projectedEntity: output.type, arity: chosen.length, object: objects.get(id) ?? '', slots: retained });
      return renderLine(output.id, type, chosen);
    },
  };
}

const renderLine = (id: string, type: string, args: readonly string[]) => '#' + id + '=' + type + '(' + args.join(',') + ');';

function addRetainedMembers(output: NonNullable<ReturnType<typeof readIndexedIfcEntity>>, list: MixedMemberRow) {
  const args = output.args.slice();
  const value = args[list.arg];
  if (output.type !== list.type || !value || !/^\((?:#\d+(?:,#\d+)*)?\)$/.test(value)) return undefined;
  const tokens = value === '()' ? [] : value.slice(1, -1).split(',');
  if (list.tokens.some(token => tokens.includes(token))) return undefined;
  args[list.arg] = '(' + [...tokens, ...list.tokens].join(',') + ')';
  return renderLine(output.id, output.type, args);
}

export function retainsDefaultCalendarBindings(proof: MixedPlanningProof, source: IfcSource, input: WriteIFCInput): boolean {
  if (proof.copiedCalendarControls.size === 0) return true;
  const calendarId = input.calendar.id;
  if (!source.opened || calendarId !== source.opened.calendar.id || input.project.calendarId !== source.opened.project.calendarId) return false;
  const remaining = new Set([...proof.copiedCalendarControls.values()].flat());
  for (const task of input.tasks) {
    if (task.calendarId === undefined || task.calendarId === calendarId) remaining.delete(source.stepIds[`task:${task.id}`]);
  }
  for (const resource of input.resources) {
    if (resource.calendarId === undefined || resource.calendarId === calendarId) remaining.delete(source.stepIds[`res:${resource.id}`]);
  }
  return remaining.size === 0;
}

export function retainMixedPlanningRows(proof: MixedPlanningProof, before: WriteIFCInput, after: WriteIFCInput, plan: WriterMergeIds) {
  const changed = proof.slots.size ? changedScopes(after, before).keys : new Set<string>();
  const compared = new Set<number>();
  return {
    complete: () => compared.size === proof.slots.size + proof.lists.size - proof.foreignOnlySets.size,
    project(id: number, line: string): string | undefined {
      const row = proof.slots.get(id), list = proof.lists.get(id);
      if (!row && !list) return line;
      const output = readIndexedIfcEntity(line);
      if (!output || Number(output.id) !== id) return undefined;
      compared.add(id);
      if (list) return addRetainedMembers(output, list);
      if (!row || output.type !== row.projectedEntity || output.args.length !== row.arity) return undefined;
      const args = output.args.slice();
      for (const [arg, token] of row.slots) {
        if (!token.constant) {
          const { entity: type, object } = row;
          if (slotHasFields(type, arg) && object
            ? slotFieldChanged(type, arg, object, changed, after, plan.sourceDayLagIds)
            : token.projected !== args[arg]) return undefined;
        }
        args[arg] = token.stored;
      }
      return renderLine(output.id, row.entity, args);
    },
  };
}

export function preservesMixedPlanning(proof: MixedPlanningProof, index: StepIndex, classification: Classification,
  copiedAggregates?: ReadonlyMap<number, readonly number[]>): boolean {
  if (classification.foreignMembers.length !== proof.members.size
    || classification.foreignOrigin.some(part => {
      const id = Number(index.id(part));
      return !proof.slots.has(id) && !proof.copiedScheduleControls.has(id) && !proof.copiedCalendarControls.has(id)
        && !copiedAggregates?.has(id);
    })) return false;
  for (const member of classification.foreignMembers) {
    const id = index.id(member), expected = proof.members.get(id);
    if (!expected) return false;
    const actual = foreignMemberBindings(index, id);
    if (expected.size !== actual.size || [...expected].some(([key, count]) => actual.get(key) !== count)) return false;
  }
  for (const [id, row] of proof.slots) {
    const part = index.chunkOf(id);
    const args = index.argTokens(part);
    if (classification.classes[part] !== 1 || index.type(part) !== row.entity || !args
      || [...row.slots].some(([arg, token]) => args[arg] !== token.stored)) return false;
  }
  for (const [id, list] of proof.lists) {
    const part = index.chunkOf(id);
    const value = index.argTokens(part)?.[list.arg];
    const tail = list.tokens.join(',') + ')';
    if (classification.classes[part] !== 1 || index.type(part) !== list.type || !value
      || !(value.endsWith(',' + tail) || value === '(' + tail)) return false;
  }
  for (const [id, { relation, owner, name }] of proof.foreignOnlySets) {
    const part = index.chunkOf(owner);
    if (part < 0) return false;
    let matches = 0;
    for (let ref = index.inStart(part); ref < index.inEnd(part); ref++) {
      const link = index.inSource(ref);
      if (index.inArg(ref) !== 4 || index.type(link) !== 'IFCRELDEFINESBYPROPERTIES') continue;
      const set = index.refAt(link, 5);
      if (index.type(set) !== 'IFCPROPERTYSET' || index.name(set) !== name) continue;
      if (Number(index.id(set)) !== id || Number(index.id(link)) !== relation) return false;
      matches++;
    }
    if (matches !== 1) return false;
  }
  return true;
}
