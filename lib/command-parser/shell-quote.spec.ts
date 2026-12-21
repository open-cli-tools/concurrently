import { describe, expect, it } from 'vitest';

import { quoteShellArguments } from './shell-quote.js';

describe.each(['cmd', 'powershell', 'posix'] as const)('%s quoting', (shellKind) => {
    const cases = [
        { argument: 'plain', cmd: 'plain', powershell: "'plain'", posix: 'plain' },
        {
            argument: 'two words',
            cmd: '"two words"',
            powershell: "'two words'",
            posix: "'two words'",
        },
        { argument: '', cmd: '""', powershell: "''", posix: "''" },
        {
            argument: 'ação 日本',
            cmd: '"ação 日本"',
            powershell: "'ação 日本'",
            posix: "'ação 日本'",
        },
        {
            argument: 'C:\\Pasta com espaço\\ação.txt',
            cmd: '"C:\\Pasta com espaço\\ação.txt"',
            powershell: "'C:\\Pasta com espaço\\ação.txt'",
            posix: "'C:\\Pasta com espaço\\ação.txt'",
        },
    ];

    it.each(cases)('quotes $argument as one argument', (row) => {
        expect(quoteShellArguments(shellKind, [row.argument])).toBe(row[shellKind]);
    });

    it('keeps multiple arguments separate', () => {
        const [first, second] = cases;
        expect(quoteShellArguments(shellKind, [first.argument, second.argument])).toBe(
            `${first[shellKind]} ${second[shellKind]}`,
        );
    });
});

describe('cmd quoting of special characters', () => {
    it.each([
        ['--noEmit', '--noEmit'],
        ['C:\\path\\to\\file.txt', 'C:\\path\\to\\file.txt'],
        ['--tags=@foo', '"--tags=@foo"'],
        ['a,b', '"a,b"'],
        ['a;b', '"a;b"'],
        ['a&b', '"a&b"'],
        ['a|b', '"a|b"'],
        ['x^y', '"x^y"'],
        ['a<b>c', '"a<b>c"'],
        ['(a)', '"(a)"'],
        ['a"b', '"a""b"'],
        ['say "hi"', '"say ""hi"""'],
        ['a\\"b', '"a\\\\""b"'],
        ['C:\\Program Files\\', '"C:\\Program Files\\\\"'],
        ['50%', '"50%%cd:~,%"'],
        ['%PATH%', '"%%cd:~,%PATH%%cd:~,%"'],
    ])('quotes %j as %j', (argument, expected) => {
        expect(quoteShellArguments('cmd', [argument])).toBe(expected);
    });

    it.each(['a\nb', 'a\rb', 'a\r\nb'])('rejects %j, which cmd.exe cannot carry', (argument) => {
        expect(() => quoteShellArguments('cmd', [argument])).toThrow(/line break/);
    });

    it.each(['powershell', 'posix'] as const)('keeps line breaks for %s', (shellKind) => {
        expect(() => quoteShellArguments(shellKind, ['a\nb'])).not.toThrow();
    });
});

describe('powershell quoting of special characters', () => {
    it.each([
        ["it's", "'it''s'"],
        ['$HOME', "'$HOME'"],
        ['$(a)', "'$(a)'"],
        ['a"b', "'a\"b'"],
        ['x\u2018y', "'x\u2018\u2018y'"],
        ['x\u2019y', "'x\u2019\u2019y'"],
        ['x\u201ay', "'x\u201a\u201ay'"],
        ['x\u201by', "'x\u201b\u201by'"],
    ])('quotes %j as %j', (argument, expected) => {
        expect(quoteShellArguments('powershell', [argument])).toBe(expected);
    });
});
