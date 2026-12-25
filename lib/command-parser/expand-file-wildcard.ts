import fs from 'node:fs';
import path from 'node:path';

import { CommandInfo } from '../command.js';
import { detectShellKind, resolveShell, ShellKind } from '../spawn.js';
import { escapeRegExp } from '../utils.js';
import { CommandParser } from './command-parser.js';
import { quoteShellArguments } from './shell-quote.js';

/**
 * Splits a command line into words, each being a run of file wildcards, quoted strings,
 * escaped characters and anything else that isn't a space or an operator.
 * An unterminated quote takes the rest of the command line.
 * Comments are kept as a single word, so that wildcards in them aren't found.
 */
const WORDS: Record<ShellKind, RegExp> = {
    posix: /#[^\n]*|(?:\*\(![^)\s]*\)|\\[^]|'[^']*(?:'|$)|"(?:\\[^]|[^"\\])*(?:"|$)|[^\s;&|<>])+/g,
    powershell:
        /#[^\n]*|(?:\*\(![^)\s]*\)|`[^]|'[^']*(?:'|$)|"(?:`[^]|[^"`])*(?:"|$)|[^\s;&|<>])+/g,
    // Single quotes mean nothing to cmd.exe, but some programs do parse them.
    cmd: /(?:\*\(![^)\s]*\)|\^[^]|'[^']*(?:'|$)|"[^"]*(?:"|$)|[^\s;&|<>])+/g,
};

/**
 * Matches a word made of a path with a `*(!<pattern>)` wildcard, optionally preceded by `--flag=`.
 * Everything else in the path must be free of quotes and of characters that shells expand.
 * It may be followed by the end of a subshell or command substitution.
 */
const FILE_WILDCARD =
    /^(-*\w[\w.-]*=)?([^'"`$()[\]{}*?!^~%#]*)\*\(!([^)]*)\)([^'"`$()[\]{}*?!^~%#]*)(\)*)$/;

/**
 * Matches the start of shell expressions in which `*(!` already has a meaning:
 * arithmetic, e.g. `$(( 2 *(!0) ))`, and conditionals, e.g. `[[ $a == *(!b) ]]`.
 * Quoted strings before it are skipped.
 */
const SHELL_EXPRESSION = /^(?:'[^']*'|"(?:\\[^]|[^"\\])*"|[^'"])*?(?:\(\(|\$\[)|^\(*\[\[$/;

/** Matches paths that mean the same to every shell when unquoted. */
const SAFE_PATH = /^[\w+\-./:]+$/;

/**
 * Finds a `*(!<pattern>)` file wildcard, and replaces the command with one command per matching
 * file or directory, except for those whose name matches `<pattern>`.
 * `*(!)` excludes nothing.
 *
 * Any other wildcard is left for the shell to expand, which gives all matches to a single command.
 * `*(!` can't be mistaken for one of these, as it's a syntax error in POSIX shells.
 */
export class ExpandFileWildcard implements CommandParser {
    constructor(
        private readonly cwd: string = process.cwd(),
        private readonly shellKind: ShellKind = detectShellKind(resolveShell()),
    ) {}

    parse(commandInfo: CommandInfo) {
        const { command, name } = commandInfo;
        const wildcard = this.findWildcard(command);
        if (!wildcard) {
            return commandInfo;
        }

        const { start, end } = wildcard;
        const matches = this.findMatches(wildcard, commandInfo.cwd || this.cwd);
        if (!matches.length) {
            // Leave it to the shell, which most likely fails. That's better than succeeding
            // without having run anything.
            return commandInfo;
        }

        return matches.map(({ file, match }) => ({
            ...commandInfo,
            command: command.slice(0, start) + this.quote(file) + command.slice(end),
            // If a custom name has been specified, it becomes the prefix.
            name: name + match,
        }));
    }

    private findWildcard(command: string) {
        for (const { 0: word, index } of command.matchAll(WORDS[this.shellKind])) {
            if (SHELL_EXPRESSION.test(word)) {
                return;
            }

            const [, flag = '', before, omission, after, closing] = FILE_WILDCARD.exec(word) || [];
            // Backslashes separate directories in Windows' shells, but are escapes in POSIX ones.
            const isEscaped = this.shellKind === 'posix' && `${before}${after}`.includes('\\');
            if (before !== undefined && !isEscaped) {
                const start = index + flag.length;
                const end = index + word.length - closing.length;
                return { start, end, before, omission, after };
            }
        }
    }

    private findMatches(
        { before, omission, after }: { before: string; omission: string; after: string },
        cwd: string,
    ) {
        // The wildcard only matches within its own segment of the path.
        const prefixStart = Math.max(before.lastIndexOf('/'), before.lastIndexOf('\\')) + 1;
        const directory = before.slice(0, prefixStart);
        const prefix = before.slice(prefixStart);
        const [suffix] = after.split(/[\\/]/, 1);
        const rest = after.slice(suffix.length);

        const wildcardRegex = new RegExp(
            `^${escapeRegExp(prefix)}(.*)${escapeRegExp(suffix)}$`,
            's',
        );
        const omissionRegex = omission ? new RegExp(omission) : undefined;
        const absoluteDirectory = path.resolve(cwd, toForwardSlashes(directory));

        const matches: { file: string; match: string }[] = [];
        for (const entry of readDirectory(absoluteDirectory).sort()) {
            const match = wildcardRegex.exec(entry)?.[1];
            if (match === undefined || omissionRegex?.test(entry)) {
                continue;
            }

            // Like in shells, hidden files must be explicitly asked for.
            if (entry.startsWith('.') && !prefix) {
                continue;
            }

            if (
                rest &&
                !fs.existsSync(path.join(absoluteDirectory, entry, toForwardSlashes(rest)))
            ) {
                continue;
            }

            matches.push({ file: `${directory}${entry}${rest}`, match });
        }
        return matches;
    }

    private quote(file: string) {
        // PowerShell doesn't run a program whose path is quoted, so only quote if necessary.
        const isSafe = SAFE_PATH.test(this.shellKind === 'posix' ? file : toForwardSlashes(file));
        return isSafe ? file : quoteShellArguments(this.shellKind, [file]);
    }
}

function toForwardSlashes(file: string) {
    return file.replaceAll('\\', '/');
}

function readDirectory(directory: string) {
    try {
        return fs.readdirSync(directory);
    } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        if (code === 'ENOENT' || code === 'ENOTDIR') {
            return [];
        }
        throw error;
    }
}
