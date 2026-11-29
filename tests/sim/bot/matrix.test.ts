// One balance-matrix run in this process, chosen by MATRIX_JOB (JSON `Job`). Spawned by `runMatrix`
// (see matrix.ts); skipped otherwise. By hand:
//   MATRIX_JOB='{"profile":"careless","difficulty":"standard","seed":1,"days":70}' npx vitest run tests/sim/bot/matrix.test.ts --silent=false
import { describe, it } from 'vitest';
import { RESULT_TAG, runJob } from './matrix';
import type { Job } from './matrix';

const spec = process.env['MATRIX_JOB'];

describe.skipIf(!spec)('balance matrix job', () => {
  it('runs one job', () => {
    const job = JSON.parse(spec!) as Job;
    console.log(RESULT_TAG + JSON.stringify(runJob(job)));
  }, 3_600_000);
});
