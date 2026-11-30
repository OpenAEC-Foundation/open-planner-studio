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
      process.exit(0);
    } else {
      console.log(`XX  ${name}: ${diffs.length} afwijking(en) van ${checks}`);
      for (const d of diffs) console.log(`   - ${d}`);
      process.exit(1);
    }
  };
  return { diffs, eq, addCheck, checkCount, finish };
}
