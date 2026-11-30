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
