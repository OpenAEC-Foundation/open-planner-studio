import { isMainThread } from 'node:worker_threads';

let voltooid = false;

export function checkVoltooid(): void {
  voltooid = true;
}

if (isMainThread) {
  process.on('exit', (code) => {
    if (code === 0 && !voltooid) {
      console.log('XX  check stopte zonder voltooiingssignaal: checkVoltooid() is na de laatste toets niet bereikt');
      process.exitCode = 1;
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
  return { diffs, eq, addCheck, checkCount, finish };
}
