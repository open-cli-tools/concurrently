import { quote as quotePosix } from 'shell-quote';

import { ShellKind } from '../spawn.js';
import { UnreachableError } from '../utils.js';

/**
 * Thrown when the shell has no way to carry an argument.
 * The message leaves the argument out, as it could be a secret that ends up in a log.
 */
export class UnsupportedArgumentError extends Error {}

/**
 * Arguments made only of these characters mean the same to cmd.exe, to batch files and to
 * the Microsoft C runtime's argument parser, so they are passed through unquoted.
 * `,`, `;` and `=` are left out: a batch file splits its `%1`, `%2`... parameters on them.
 */
const CMD_SAFE_ARGUMENT = /^[\w+\-./:@\\]+$/;

/**
 * Quotes an argument for a command line that runs through `cmd.exe /s /c`.
 *
 * - A line break can't be carried: cmd.exe ends the command at LF and drops CR,
 *   which would silently lose the rest of the command line. Such arguments are rejected.
 * - Anything outside the safe set is double-quoted, so `&`, `|`, `<`, `>`, `^`, `(`, `)`,
 *   `,`, `;` and `=` are literal text to cmd.exe and to batch files.
 * - An embedded `"` becomes `""`. That keeps cmd.exe's quote state in step with the
 *   argument, including when a `.cmd`/`.bat` shim parses the arguments a second time,
 *   and the C runtime reads `""` inside quotes as one literal quote.
 * - Backslashes are doubled only where they come before a quote, following the C runtime rules,
 *   or trailing on the argument.
 * - `%` is followed by `%cd:~,%`, which expands to nothing. That breaks up any `%VAR%`,
 *   which cmd.exe would otherwise expand even inside quotes.
 */
function quoteCmdArgument(argument: string) {
    if (/[\r\n]/.test(argument)) {
        throw new UnsupportedArgumentError(
            "An argument contains a line break, which cmd.exe can't pass through",
        );
    }
    if (CMD_SAFE_ARGUMENT.test(argument)) {
        return argument;
    }

    const escaped = argument
        .replace(/(\\*)"/g, '$1$1""')
        .replace(/(\\+)$/, '$1$1')
        .replaceAll('%', '%%cd:~,%');
    return `"${escaped}"`;
}

/**
 * Quotes an argument as a PowerShell single-quoted string, which expands nothing.
 * PowerShell also treats the typographic single quotes U+2018 to U+201B as quote
 * characters, so every one of them is doubled, as PowerShell's own escaping does.
 */
function quotePowerShellArgument(argument: string) {
    // ASCII ' plus typographic singles U+2018–U+201B (contiguous, so a range works).
    return `'${argument.replace(/['\u2018-\u201B]/g, '$&$&')}'`;
}

export function quoteShellArguments(shellKind: ShellKind, args: string[]) {
    switch (shellKind) {
        case 'cmd':
            return args.map(quoteCmdArgument).join(' ');
        case 'powershell':
            return args.map(quotePowerShellArgument).join(' ');
        case 'posix':
            return quotePosix(args);
        default:
            throw new UnreachableError(shellKind);
    }
}
