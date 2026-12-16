import { describe, expect, it } from 'vitest';

import { extractRawOption } from './parse-raw-option.js';

describe('#extractRawOption()', () => {
    it('leaves argv untouched when raw option is absent', () => {
        expect(extractRawOption(['echo a', 'echo b'], {})).toEqual({
            argv: ['echo a', 'echo b'],
            raw: undefined,
        });
    });

    it('keeps bare --raw and -r as boolean true without consuming commands', () => {
        expect(extractRawOption(['--raw', 'echo foo', 'echo bar'], {})).toEqual({
            argv: ['echo foo', 'echo bar'],
            raw: true,
        });
        expect(extractRawOption(['-r', 'echo foo', 'echo bar'], {})).toEqual({
            argv: ['echo foo', 'echo bar'],
            raw: true,
        });
        expect(extractRawOption(['--raw', 'ls', 'pwd'], {})).toEqual({
            argv: ['ls', 'pwd'],
            raw: true,
        });
        expect(extractRawOption(['--raw', 'true', 'false'], {})).toEqual({
            argv: ['true', 'false'],
            raw: true,
        });
    });

    it('supports --no-raw and explicit --raw=true / --raw=false', () => {
        expect(extractRawOption(['--raw', '--no-raw', 'echo foo'], {})).toEqual({
            argv: ['echo foo'],
            raw: false,
        });
        expect(extractRawOption(['--raw=true', 'echo foo'], {})).toEqual({
            argv: ['echo foo'],
            raw: true,
        });
        expect(extractRawOption(['--raw=false', 'echo foo'], {})).toEqual({
            argv: ['echo foo'],
            raw: false,
        });
    });

    it('parses explicit --raw=<targets> and -r=<targets> comma-separated lists', () => {
        expect(extractRawOption(['--raw=foo,bar,1,2,3', 'echo a', 'echo b'], {})).toEqual({
            argv: ['echo a', 'echo b'],
            raw: ['foo', 'bar', '1', '2', '3'],
        });
        expect(extractRawOption(['-r=0', 'echo a', 'echo b'], {})).toEqual({
            argv: ['echo a', 'echo b'],
            raw: ['0'],
        });
    });

    it('parses space-separated indices and comma-separated target lists', () => {
        expect(extractRawOption(['--raw', '0', 'echo a', 'echo b'], {})).toEqual({
            argv: ['echo a', 'echo b'],
            raw: ['0'],
        });
        expect(extractRawOption(['-r', '0,2', 'echo a', 'echo b', 'echo c'], {})).toEqual({
            argv: ['echo a', 'echo b', 'echo c'],
            raw: ['0', '2'],
        });
        expect(extractRawOption(['--raw', 'foo,bar,1', 'echo a', 'echo b'], {})).toEqual({
            argv: ['echo a', 'echo b'],
            raw: ['foo', 'bar', '1'],
        });
    });

    it('recognizes single command names declared via --names / -n', () => {
        expect(extractRawOption(['-n', 'foo,bar', '--raw', 'foo', 'echo a', 'echo b'], {})).toEqual(
            {
                argv: ['-n', 'foo,bar', 'echo a', 'echo b'],
                raw: ['foo'],
            },
        );
        expect(extractRawOption(['--names=api,web', '-r', 'web', 'echo a', 'echo b'], {})).toEqual({
            argv: ['--names=api,web', 'echo a', 'echo b'],
            raw: ['web'],
        });
    });

    it('handles combined short flags, value flags, and passthrough -- separator', () => {
        expect(extractRawOption(['-kr', 'echo a', 'echo b'], {})).toEqual({
            argv: ['-k', 'echo a', 'echo b'],
            raw: true,
        });
        expect(extractRawOption(['--prefix', '--raw', 'echo a'], {})).toEqual({
            argv: ['--prefix', '--raw', 'echo a'],
            raw: undefined,
        });
        expect(extractRawOption(['-P', 'echo {1}', '--', '--raw', 'arg'], {})).toEqual({
            argv: ['-P', 'echo {1}', '--', '--raw', 'arg'],
            raw: undefined,
        });
    });

    it('merges repeated targeted --raw flags and reads CONCURRENTLY_RAW env var', () => {
        expect(extractRawOption(['--raw', '0', '--raw=1', 'echo a', 'echo b'], {})).toEqual({
            argv: ['echo a', 'echo b'],
            raw: ['0', '1'],
        });
        expect(extractRawOption(['echo a', 'echo b'], { CONCURRENTLY_RAW: '0,foo' })).toEqual({
            argv: ['echo a', 'echo b'],
            raw: ['0', 'foo'],
        });
        expect(extractRawOption(['--no-raw', 'echo a'], { CONCURRENTLY_RAW: 'true' })).toEqual({
            argv: ['echo a'],
            raw: false,
        });
    });
});
