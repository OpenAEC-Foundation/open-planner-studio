import { isMainThread } from 'node:worker_threads';

let voltooid = false;

export function checkVoltooid(): void {
  voltooid = true;
}

const [sliceIndex, sliceCount] = (process.env.OPS_SLICE ?? '1/1').split('/').map(Number);
let unitsSeen = 0;
let unitsRun = 0;

export function inSlice(): boolean {
  const mine = unitsSeen++ % sliceCount === sliceIndex - 1;
  if (mine) unitsRun++;
  return mine;
}

if (isMainThread) {
  process.on('exit', (code) => {
    if (code === 0 && !voltooid) {
      console.log('XX  check stopte zonder voltooiingssignaal: checkVoltooid() is na de laatste toets niet bereikt');
      process.exitCode = 1;
    }
    if (sliceCount > 1) {
      console.log(`${unitsRun > 0 ? 'OK ' : 'XX '} deel ${sliceIndex}/${sliceCount}: ${unitsRun} van ${unitsSeen} toetsen`);
      if (unitsRun === 0) process.exitCode = 1;
    }
  });
}

export function createCheckKit() {
  const diffs: string[] = [];
  let checks = 0;
  const eq = (label: string, got: unknown, want: unknown): void => {
    checks++;
    if (JSON.stringify(got) !== JSON.stringify(want)) diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
  };
  const ok = (label: string, condition: boolean): void => {
    checks++;
    if (!condition) diffs.push(label);
  };
  const addCheck = (): void => {
    checks++;
  };
  const checkCount = (): number => checks;
  const finish = (name: string): void => {
    if (diffs.length === 0) {
      console.log(`OK  ${name}: alle checks groen (${checks})`);
      checkVoltooid();
      process.exit(0);
    } else {
      console.log(`XX  ${name}: ${diffs.length} afwijking(en) van ${checks}`);
      for (const d of diffs) console.log(`   - ${d}`);
      process.exit(1);
    }
  };
  return { diffs, eq, ok, addCheck, checkCount, finish };
}
