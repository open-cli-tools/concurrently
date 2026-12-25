import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CommandInfo } from '../command.js';
import { ShellKind } from '../spawn.js';
import { ExpandFileWildcard } from './expand-file-wildcard.js';

let cwd: string;

const createFiles = (...files: string[]) => {
    for (const file of files) {
        fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
        fs.writeFileSync(path.join(cwd, file), '');
    }
};

const parse = (
    command: string,
    { shellKind = 'posix', ...info }: Partial<CommandInfo> & { shellKind?: ShellKind } = {},
) => new ExpandFileWildcard(cwd, shellKind).parse({ name: '', ...info, command });

beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'concurrently-'));
});

afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(cwd, { recursive: true, force: true });
});

describe('expanding', () => {
    beforeEach(() => {
        createFiles(
            'webpack.config.base.js',
            'webpack.config.dev.js',
            'webpack.config.prod.js',
            'webpack.config.prod.ts',
            'package.json',
        );
    });

    it('expands to one command per file, named after the wildcard match', () => {
        expect(parse('webpack --config webpack.config.*(!base).js --watch')).toEqual([
            { name: 'dev', command: 'webpack --config webpack.config.dev.js --watch' },
            { name: 'prod', command: 'webpack --config webpack.config.prod.js --watch' },
        ]);
    });

    it('excludes nothing if the pattern is empty', () => {
        expect(parse('webpack --config webpack.config.*(!).js')).toEqual([
            { name: 'base', command: 'webpack --config webpack.config.base.js' },
            { name: 'dev', command: 'webpack --config webpack.config.dev.js' },
            { name: 'prod', command: 'webpack --config webpack.config.prod.js' },
        ]);
    });

    it('excludes files using a regular expression', () => {
        expect(parse('webpack --config webpack.config.*(!base|\\.dev\\.).js')).toEqual([
            { name: 'prod', command: 'webpack --config webpack.config.prod.js' },
        ]);
    });

    it('uses existing command name as prefix, and keeps other command properties', () => {
        const info = { name: 'w:', prefixColor: 'red', env: { foo: 'bar' } };
        expect(parse('webpack --config webpack.config.*(!base).js', info)).toEqual([
            { ...info, name: 'w:dev', command: 'webpack --config webpack.config.dev.js' },
            { ...info, name: 'w:prod', command: 'webpack --config webpack.config.prod.js' },
        ]);
    });

    it('expands a wildcard given as the value of a flag', () => {
        expect(parse('webpack --config=webpack.config.*(!base|dev).js')).toEqual([
            { name: 'prod', command: 'webpack --config=webpack.config.prod.js' },
        ]);
    });

    it('expands a wildcard given as the value of a flag with dots', () => {
        expect(parse('foo --config.file=webpack.config.*(!base|dev).js')).toEqual([
            { name: 'prod', command: 'foo --config.file=webpack.config.prod.js' },
        ]);
    });

    it('expands a wildcard at the end of a subshell', () => {
        expect(parse('(echo $(cat webpack.config.*(!base|dev).js))')).toEqual([
            { name: 'prod', command: '(echo $(cat webpack.config.prod.js))' },
        ]);
    });

    it('expands a wildcard after other shell syntax', () => {
        expect(parse(`echo "it's" \\' '((' && cat webpack.config.*(!base|dev).js|wc`)).toEqual([
            {
                name: 'prod',
                command: `echo "it's" \\' '((' && cat webpack.config.prod.js|wc`,
            },
        ]);
    });

    it("uses the command's cwd over the default one", () => {
        createFiles('nested/webpack.config.qa.js');
        const info = { cwd: path.join(cwd, 'nested') };
        expect(parse('webpack --config webpack.config.*(!).js', info)).toEqual([
            { ...info, name: 'qa', command: 'webpack --config webpack.config.qa.js' },
        ]);
    });
});

describe('directories', () => {
    beforeEach(() => {
        createFiles(
            'packages/client/tsconfig.json',
            'packages/legacy/tsconfig.json',
            'packages/server/tsconfig.json',
            'packages/docs/index.md',
            'packages/README.md',
        );
    });

    it('expands to directories containing the rest of the path', () => {
        expect(parse('tsc -p ./packages/*(!legacy)/tsconfig.json')).toEqual([
            { name: 'client', command: 'tsc -p ./packages/client/tsconfig.json' },
            { name: 'server', command: 'tsc -p ./packages/server/tsconfig.json' },
        ]);
    });

    it('only tests the excluded pattern against the matched name', () => {
        expect(parse('cat packages/*(!packages|docs).md')).toEqual([
            { name: 'README', command: 'cat packages/README.md' },
        ]);
    });

    it.each(['cmd', 'powershell'] as const)('supports backslashes on %s', (shellKind) => {
        expect(parse('tsc -p packages\\*(!legacy)\\tsconfig.json', { shellKind })).toEqual([
            { name: 'client', command: 'tsc -p packages\\client\\tsconfig.json' },
            { name: 'server', command: 'tsc -p packages\\server\\tsconfig.json' },
        ]);
    });
});

it.each([
    ['posix', "cat 'a & b.txt'"],
    ['powershell', "cat 'a & b.txt'"],
    ['cmd', 'cat "a & b.txt"'],
] as const)('quotes files with special characters on %s', (shellKind, command) => {
    createFiles('a & b.txt');
    expect(parse('cat *(!).txt', { shellKind })).toEqual([{ name: 'a & b', command }]);
});

it('only matches hidden files if the wildcard comes after a dot', () => {
    createFiles('.env', 'env', '.env.local', '.env.prod');
    expect(parse('cat *(!)')).toEqual([{ name: 'env', command: 'cat env' }]);
    expect(parse('cat .env.*(!local)')).toEqual([{ name: 'prod', command: 'cat .env.prod' }]);
});

describe('returns same command', () => {
    beforeEach(() => {
        createFiles('a.js', 'b.js', '2', '$dir/a.js', 'nested/b.js');
    });

    it.each([
        ['has no wildcard', 'eslint a.js'],
        ['has a shell wildcard', 'eslint *.js'],
        ['has an extended shell wildcard', 'eslint !(a).js *(a|b).js'],
        ['has a single quoted wildcard', "eslint '*(!a).js'"],
        ['has a double quoted wildcard', 'eslint "*(!a).js"'],
        ['has a wildcard within a longer quoted argument', "node -e 'f( *(!a).js )'"],
        ['has a wildcard after an escaped quote', 'echo "\\" *(!a).js"'],
        ['has an escaped wildcard', 'eslint nested\\*(!a).js'],
        ['has a wildcard in a comment', 'eslint a.js # not *(!a).js'],
        ['has arithmetic', 'echo $((2*(!0)))'],
        ['has arithmetic with spaces', 'echo $(( 2 *(!0) ))'],
        ['has arithmetic after a quoted string', "echo 'n='$(( 2 *(!0) ))"],
        ['has arithmetic in square brackets', 'echo $[ 2 *(!0) ]'],
        ['has a conditional expression', '[[ a.js == *(!b) ]]'],
        ['has a conditional expression in a subshell', '([[ a.js == *(!b) ]])'],
        ['has a variable in the path', 'eslint $dir/*(!b).js'],
        ['matches no files', 'eslint *(!).ts'],
        ['excludes all files', 'eslint *(!a|b).js'],
        ['refers to a directory that does not exist', 'eslint nope/*(!a).js'],
        ['refers to a file as if it was a directory', 'eslint a.js/*(!a).js'],
    ])('if it %s', (_, command) => {
        const commandInfo = { name: '', command };
        expect(new ExpandFileWildcard(cwd, 'posix').parse(commandInfo)).toBe(commandInfo);
    });
});

it('throws if the directory cannot be read', () => {
    vi.spyOn(fs, 'readdirSync').mockImplementation(() => {
        throw Object.assign(new Error('nope'), { code: 'EACCES' });
    });
    expect(() => parse('eslint *(!a).js')).toThrow('nope');
});
