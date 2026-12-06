import assert from 'node:assert/strict';
import { loadStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { resourceFixture } from './ifcResourceFixture';
import { settledAfterOpen } from './scanNaOpenen';

installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { nativeRenameIndex } = await import('@/services/ifc/foreign/mergeNativeRename');
const { taskSaveIntent } = await import('@/services/ifc/foreign/mergeEditIntent');
const { writeVerifiedResources } = await import('@/services/ifc/foreign/mergeResourceVerification');
const { writeIFCWithChoices } = await import('@/services/ifc/ifcWriter');
const { provenOracleRefusal } = await import('./provenOracle');

const { bytes, date, stepResource } = await resourceFixture(190000);
const { store } = createAppStoreContext();
store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
await store.getState().openOpenedFile({ name: 'resources.ifc', content: '', bytes, ref: null });
await settledAfterOpen(store);
const before = store.getState(), source = before.ifcSource!;
const cached = nativeRenameIndex(source);
assert.ok(cached);
const linked = before.resources.find(resource => source.stepIds['res:' + resource.id] === Number(stepResource))!;
before.updateResource(linked.id, { costPerHour: 91.25 });
const input = buildWriteIFCInput(store.getState(), 'merge');
assert.equal(input.resources.find(resource => resource.id === linked.id)?.costPerHour, 91.25);
const written = writeIFCWithChoices(input, date).content;
assert.ok(!written.includes('91.25') && written.includes('IFCMONETARYMEASURE(90.'), 'De emitter in deze bundel schrijft 91.25 als 90.');
const intent = taskSaveIntent(source.opened!, input);
assert.equal(intent?.kind, 'resources');
if (intent?.kind !== 'resources') throw new Error('geen resources-bewerking');
const proven = { ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } } as const;
const candidate = await writeVerifiedResources(proven, cached, intent.edit, date);
assert.ok(candidate, 'De productiecontrole toetst structuur en volgorde, niet de waarde die de emitter schrijft.');
const refusal = await provenOracleRefusal(proven, candidate.prepared);
assert.ok(refusal,
  `Een kandidaat van een emitter die 91.25 als 90 schrijft, gaat niet door de opslagproef van het resource-bewijs: ${refusal}`);
console.log('OK resources emitter: de schrijffout die ook de vergelijkingswriter maakt, valt in de opslagproef buiten het bewijs');
