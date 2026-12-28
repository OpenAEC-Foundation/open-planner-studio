import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const OLD_TASK_NAME = String.raw`Set up \X2\00E9\X0\ site`;

function villaText(root: string): string {
  return readFileSync(join(root, 'public', 'examples', '10-villa-wassenaar.ifc'), 'utf8');
}

export function oldOwnSource(root: string): string {
  const villa = villaText(root);
  const task = "#52=IFCTASK('1tOTGtWTg8bYqp7BjjuF0J',#6,'Set up site'";
  if (!villa.includes(task)) throw new Error('de villa heeft de taak Set up site niet meer');
  return villa.replace("#5=IFCAPPLICATION(#4,'0.2',", "#5=IFCAPPLICATION(#4,'0.1',")
    .replace(task, `#52=IFCTASK('1tOTGtWTg8bYqp7BjjuF0J',$,'${OLD_TASK_NAME}'`);
}

const REVIEW_TASK = "#52=IFCTASK('1tOTGtWTg8bYqp7BjjuF0J',#6,'Set up site',$,$,'1.1',$,$,$,.F.,$,#51,.LOGISTIC.);";
const REVIEW_WORK_METHOD = "'Werkwijze uit ander pakket'";

export function foreignWorkMethodSource(root: string): Buffer {
  const villa = villaText(root);
  const task = `#52=IFCTASK('1tOTGtWTg8bYqp7BjjuF0J',$,'Set up site',$,$,'1.1',$,$,${REVIEW_WORK_METHOD},.F.,$,#51,.LOGISTIC.);`;
  if (!villa.includes(REVIEW_TASK)) throw new Error('de villa heeft taak #52 niet meer zoals in de review');
  return Buffer.from(villa.replace(REVIEW_TASK, task));
}
