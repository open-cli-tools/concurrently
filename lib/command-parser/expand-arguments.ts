import { CommandInfo } from '../command.js';
import { detectShellKind, resolveShell, ShellKind } from '../spawn.js';
import { CommandParser } from './command-parser.js';
import { quoteShellArguments } from './shell-quote.js';

/**
 * Replace placeholders with additional arguments.
 */
export class ExpandArguments implements CommandParser {
    constructor(
        private readonly additionalArguments: string[],
        private readonly shellKind: ShellKind = detectShellKind(resolveShell()),
    ) {}

    parse(commandInfo: CommandInfo) {
        const command = commandInfo.command.replace(
            /\\?\{([@*]|[1-9]\d*)\}/g,
            (match, placeholderTarget: string) => {
                // Don't replace the placeholder if it is escaped by a backslash.
                if (match.startsWith('\\')) {
                    return match.slice(1);
                }

                if (this.additionalArguments.length > 0) {
                    // Replace numeric placeholder if value exists in additional arguments.
                    if (+placeholderTarget <= this.additionalArguments.length) {
                        return quoteShellArguments(this.shellKind, [
                            this.additionalArguments[+placeholderTarget - 1],
                        ]);
                    }

                    // Replace all arguments placeholder.
                    if (placeholderTarget === '@') {
                        return quoteShellArguments(this.shellKind, this.additionalArguments);
                    }

                    // Replace combined arguments placeholder.
                    if (placeholderTarget === '*') {
                        return quoteShellArguments(this.shellKind, [
                            this.additionalArguments.join(' '),
                        ]);
                    }
                }

                // Replace placeholder with empty string
                // if value doesn't exist in additional arguments.
                return '';
            },
        );

        return { ...commandInfo, command };
    }
}
