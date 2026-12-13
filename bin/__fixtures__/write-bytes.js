/*
 * Writes a fixed number of 'x' bytes to stdout, then exits with the given code.
 * Used to stress pipe backpressure without building a giant string in the test.
 */
import process from 'node:process';

const size = Number(process.argv[2]);
const exitCode = Number(process.argv[3] ?? 0);
if (!Number.isInteger(size) || size < 0 || !Number.isInteger(exitCode)) {
    console.error('usage: write-bytes size [exitCode]');
    process.exit(1);
}

const chunk = Buffer.alloc(Math.min(size, 64 * 1024), 0x78);
for (let left = size; left > 0;) {
    const n = Math.min(left, chunk.length);
    process.stdout.write(n === chunk.length ? chunk : chunk.subarray(0, n));
    left -= n;
}
process.exitCode = exitCode;
