import fs from 'node:fs';
import path from 'node:path';

import { CommandInfo } from '../command.js';
import JSONC from '../jsonc.js';
import { escapeRegExp } from '../utils.js';
import { CommandParser } from './command-parser.js';

// Matches a negative filter surrounded by '(!' and ')'.
const OMISSION = /\(!([^)]+)\)/;

/**
 * Finds wildcards in 'npm/yarn/pnpm/bun run', 'node --run' and 'deno task'
 * commands and replaces them with all matching scripts in the NodeJS and Deno
 * configuration files of the command's working directory.
 */
export class ExpandWildcard implements CommandParser {
    static readDeno(cwd = '') {
        try {
            let json: string = '{}';
            const denoJson = path.join(cwd, 'deno.json');
            const denoJsonc = path.join(cwd, 'deno.jsonc');

            if (fs.existsSync(denoJson)) {
                json = fs.readFileSync(denoJson, { encoding: 'utf-8' });
            } else if (fs.existsSync(denoJsonc)) {
                json = fs.readFileSync(denoJsonc, { encoding: 'utf-8' });
            }

            return JSONC.parse(json);
        } catch {
            return {};
        }
    }

    static readPackage(cwd = '') {
        try {
            let json: string = '{}';
            const packageJson = path.join(cwd, 'package.json');
            const packageJson5 = path.join(cwd, 'package.json5');

            if (fs.existsSync(packageJson)) {
                json = fs.readFileSync(packageJson, { encoding: 'utf-8' });
            } else if (fs.existsSync(packageJson5)) {
                json = fs.readFileSync(packageJson5, { encoding: 'utf-8' });
            }

            return JSONC.parse(json);
        } catch {
            return {};
        }
    }

    private readonly packageScripts = new Map<string, string[]>();
    private readonly denoTasks = new Map<string, string[]>();

    constructor(
        private readonly cwd = '',
        private readonly readDeno = ExpandWildcard.readDeno,
        private readonly readPackage = ExpandWildcard.readPackage,
    ) {}

    private relevantScripts(command: string, cwd: string): string[] {
        let packageScripts = this.packageScripts.get(cwd);
        if (!packageScripts) {
            packageScripts = Object.keys(this.readPackage(cwd).scripts || {});
            this.packageScripts.set(cwd, packageScripts);
        }

        if (command === 'deno task') {
            let denoTasks = this.denoTasks.get(cwd);
            if (!denoTasks) {
                // If Deno tries to run a task that doesn't exist,
                // it can fall back to running a script with the same name.
                // Therefore, the actual list of tasks is the union of the tasks and scripts.
                denoTasks = [
                    ...new Set([...Object.keys(this.readDeno(cwd).tasks || {}), ...packageScripts]),
                ];
                this.denoTasks.set(cwd, denoTasks);
            }

            return denoTasks;
        }

        return packageScripts;
    }

    parse(commandInfo: CommandInfo) {
        // We expect one of the following patterns:
        // - <npm|yarn|pnpm|bun> run <script> [args]
        // - node --run <script> [args]
        // - deno task <script> [args]
        const [, command, scriptGlob, args] =
            /((?:npm|yarn|pnpm|bun) run|node --run|deno task) (\S+)([^&]*)/.exec(
                commandInfo.command,
            ) || [];

        const wildcardPosition = (scriptGlob || '').indexOf('*');

        // If the regex didn't match an npm script, or it has no wildcard,
        // then we have nothing to do here
        if (wildcardPosition === -1) {
            return commandInfo;
        }

        const [, omission] = OMISSION.exec(scriptGlob) || [];
        const scriptGlobSansOmission = scriptGlob.replace(OMISSION, '');
        const preWildcard = escapeRegExp(scriptGlobSansOmission.slice(0, wildcardPosition));
        const postWildcard = escapeRegExp(scriptGlobSansOmission.slice(wildcardPosition + 1));
        const wildcardRegex = new RegExp(`^${preWildcard}(.*?)${postWildcard}$`);
        // If 'commandInfo.name' doesn't match 'scriptGlob', this means a custom name
        // has been specified and thus becomes the prefix (as described in the README).
        const prefix = commandInfo.name !== scriptGlob ? commandInfo.name : '';

        const commands: CommandInfo[] = [];

        for (const script of this.relevantScripts(command, commandInfo.cwd || this.cwd)) {
            if (omission && new RegExp(omission).test(script)) {
                continue;
            }

            const result = wildcardRegex.exec(script);
            const match = result?.[1];
            if (match !== undefined) {
                commands.push({
                    ...commandInfo,
                    command: `${command} ${script}${args}`,
                    // Will use an empty command name if no prefix has been specified and
                    // the wildcard match is empty, e.g. if `npm:watch-*` matches `npm run watch-`.
                    name: prefix + match,
                });
            }
        }

        return commands;
    }
}
