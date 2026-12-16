import { CommandIdentifier } from '../lib/command.js';

const VALUE_FLAGS = new Set([
    '--max-processes',
    '--maxProcesses',
    '-m',
    '--names',
    '-n',
    '--success',
    '-s',
    '--hide',
    '--show',
    '--shell',
    '--teardown',
    '--kill-signal',
    '--killSignal',
    '--ks',
    '--kill-timeout',
    '--killTimeout',
    '--prefix',
    '-p',
    '--prefix-colors',
    '--prefixColors',
    '-c',
    '--prefix-length',
    '--prefixLength',
    '-l',
    '--timestamp-format',
    '--timestampFormat',
    '-t',
    '--restart-tries',
    '--restartTries',
    '--restart-after',
    '--restartAfter',
    '--default-input-target',
    '--defaultInputTarget',
]);

function parseRawIdentifiers(value: string): string[] {
    return value
        .split(',')
        .map((id) => id.trim())
        .filter((id) => id.length > 0);
}

function collectDeclaredNames(
    argv: readonly string[],
    env: Record<string, string | undefined>,
): Set<string> {
    const names = new Set<string>();
    const addNames = (rawNames?: string) => {
        if (!rawNames) {
            return;
        }
        for (const name of rawNames.split(',')) {
            const trimmed = name.trim();
            if (trimmed) {
                names.add(trimmed);
            }
        }
    };

    addNames(env.CONCURRENTLY_NAMES);

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--') {
            break;
        }
        if (arg === '-n' || arg === '--names') {
            addNames(argv[i + 1]);
            i++;
        } else if (arg.startsWith('--names=')) {
            addNames(arg.slice('--names='.length));
        } else if (arg.startsWith('-n=')) {
            addNames(arg.slice('-n='.length));
        }
    }

    return names;
}

function isTargetListToken(next: string | undefined, declaredNames: ReadonlySet<string>): boolean {
    if (!next || next.startsWith('-')) {
        return false;
    }

    const trimmed = next.trim();
    if (!trimmed) {
        return false;
    }

    if (/^\d+(,\d+)*$/.test(trimmed)) {
        return true;
    }

    if (declaredNames.has(trimmed)) {
        return true;
    }

    if (next.includes(',')) {
        const parts = parseRawIdentifiers(next);
        return (
            parts.length > 0 && parts.every((part) => declaredNames.has(part) || !/\s/.test(part))
        );
    }

    return false;
}

function parseExplicitRawValue(value: string): boolean | CommandIdentifier[] {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') {
        return true;
    }
    if (normalized === 'false') {
        return false;
    }
    return parseRawIdentifiers(value);
}

function mergeRawValue(
    current: boolean | CommandIdentifier[] | undefined,
    nextIds: CommandIdentifier[],
): CommandIdentifier[] {
    return Array.isArray(current) ? [...current, ...nextIds] : nextIds;
}

/**
 * Extracts `--raw` / `-r` (boolean or comma-separated command targets) before `yargs` parses `argv`.
 *
 * Because `concurrently` accepts positional command strings immediately after flags (e.g.
 * `concurrently --raw "echo a" "echo b"` or `concurrently --raw ls pwd`), letting `yargs` treat
 * `--raw` as a string option would greedily consume commands. Pre-parsing preserves full backwards
 * compatibility for boolean `--raw`/`-r` while supporting `--raw=foo,1` and `--raw 0,1`.
 */
export function extractRawOption(
    argv: readonly string[],
    env: Record<string, string | undefined> = process.env,
): {
    argv: string[];
    raw: boolean | CommandIdentifier[] | undefined;
} {
    const declaredNames = collectDeclaredNames(argv, env);
    const filteredArgv: string[] = [];
    let raw: boolean | CommandIdentifier[] | undefined;
    let sawCliFlag = false;

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];

        if (arg === '--') {
            filteredArgv.push(...argv.slice(i));
            break;
        }

        if (VALUE_FLAGS.has(arg)) {
            filteredArgv.push(arg);
            if (i + 1 < argv.length) {
                filteredArgv.push(argv[++i]);
            }
            continue;
        }

        if (arg === '--no-raw') {
            sawCliFlag = true;
            raw = false;
            continue;
        }

        if (arg.startsWith('--raw=')) {
            sawCliFlag = true;
            const parsed = parseExplicitRawValue(arg.slice('--raw='.length));
            raw = Array.isArray(parsed) ? mergeRawValue(raw, parsed) : parsed;
            continue;
        }

        if (arg.startsWith('-r=')) {
            sawCliFlag = true;
            const parsed = parseExplicitRawValue(arg.slice('-r='.length));
            raw = Array.isArray(parsed) ? mergeRawValue(raw, parsed) : parsed;
            continue;
        }

        if (arg === '--raw' || arg === '-r') {
            sawCliFlag = true;
            const next = argv[i + 1];
            if (isTargetListToken(next, declaredNames)) {
                raw = mergeRawValue(raw, parseRawIdentifiers(next));
                i++;
            } else {
                raw = true;
            }
            continue;
        }

        if (/^-[a-zA-Z]+$/.test(arg) && !arg.startsWith('--') && arg.includes('r')) {
            sawCliFlag = true;
            raw = true;
            const remaining = arg.slice(1).replace(/r/g, '');
            if (remaining) {
                filteredArgv.push(`-${remaining}`);
            }
            continue;
        }

        filteredArgv.push(arg);
    }

    if (!sawCliFlag && env.CONCURRENTLY_RAW !== undefined && env.CONCURRENTLY_RAW !== '') {
        raw = parseExplicitRawValue(env.CONCURRENTLY_RAW);
    }

    return { argv: filteredArgv, raw };
}
