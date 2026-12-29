import { exec as originalExec, execFile as originalExecFile } from 'node:child_process';
import process from 'node:process';
import util from 'node:util';

import { beforeAll, expect, it } from 'vitest';

const exec = util.promisify(originalExec);
const execFile = util.promisify(originalExecFile);

beforeAll(async () => {
    await exec('pnpm run build');
}, 20_000);

it('spawns binary', async () => {
    await expect(exec('node dist/bin/index.js "echo test"')).resolves.toBeDefined();
});

it('finishes when the process limit is much larger than the command count', async () => {
    // Use a separate process so a synchronous scheduling loop cannot hang the test runner.
    const { stdout } = await execFile(
        process.execPath,
        [
            'dist/bin/index.js',
            '--raw',
            '--max-processes',
            String(Number.MAX_SAFE_INTEGER),
            'echo first',
            'echo second',
        ],
        { timeout: 10_000, killSignal: 'SIGKILL' },
    );

    expect(stdout.trim().split(/\r?\n/).sort()).toEqual(['first', 'second']);
}, 20_000);

it.each(['cjs-import', 'cjs-require', 'esm'])('loads library in %s context', async (project) => {
    // Use as separate execs as tsc outputs to stdout, instead of stderr, and so its text isn't shown
    await exec(`pnpm exec tsc -p ${project}`, { cwd: __dirname }).catch((err) =>
        Promise.reject(err),
    );
    await expect(
        exec(`node ${project}/dist/smoke-test.js`, { cwd: __dirname }),
    ).resolves.toBeDefined();
});
