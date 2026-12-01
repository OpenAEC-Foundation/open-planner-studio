import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readStepGrammar } from '@/services/ifc/ifcReader';
import { stepInstanceBudget } from '@/services/ifc/stepInstanceBudget';

for (const file of process.argv.slice(2)) {
  const content = readFileSync(file, 'utf8');
  const grammar = readStepGrammar(content);
  const records = grammar['instanceRecords'];
  console.log(JSON.stringify({
    file,
    sha256: createHash('sha256').update(content).digest('hex'),
    units: content.length,
    grammar: grammar.state,
    model: grammar.model,
    literal: grammar.literalStrings,
    budget: stepInstanceBudget(content.length),
    used: records?.bytes ?? null,
    records: records?.length ?? null,
    fallback: records === undefined,
  }));
}
