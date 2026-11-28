import { pathToFileURL } from 'node:url';

const target = process.argv[2];
if (!target) {
  console.error('XX run-check: geen bundelpad meegegeven');
  process.exit(1);
}
process.argv.splice(1, 1);
let finished = false;
const realExit = process.exit.bind(process);
process.exit = (code) => {
  finished = true;
  realExit(code);
};
process.on('exit', () => {
  if (!finished) {
    console.error(`XX ${target}: de check eindigde zonder zijn einde te halen (een belofte bleef hangen)`);
    process.exitCode = 1;
  }
});
try {
  await import(pathToFileURL(target).href);
  finished = true;
} catch (error) {
  finished = true;
  console.error(error);
  process.exitCode = 1;
}
