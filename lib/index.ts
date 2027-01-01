import process from 'node:process';
import { Readable } from 'node:stream';

import { assertNotRuntime } from './assert.js';
import { CloseEvent, Command, CommandIdentifier, TimerEvent } from './command.js';
import {
    concurrently as createConcurrently,
    ConcurrentlyCommandInput,
    ConcurrentlyOptions as BaseConcurrentlyOptions,
    ConcurrentlyResult,
} from './concurrently.js';
import type { FlowController } from './flow-control/flow-controller.js';
import { InputHandler } from './flow-control/input-handler.js';
import { KillOnSignal } from './flow-control/kill-on-signal.js';
import { KillOthers, ProcessCloseCondition } from './flow-control/kill-others.js';
import { LogError } from './flow-control/log-error.js';
import { LogExit } from './flow-control/log-exit.js';
import { LogOutput } from './flow-control/log-output.js';
import { LogTimings } from './flow-control/log-timings.js';
import { LoggerPadding } from './flow-control/logger-padding.js';
import { OutputErrorHandler } from './flow-control/output-error-handler.js';
import { RestartDelay, RestartProcess } from './flow-control/restart-process.js';
import { Teardown } from './flow-control/teardown.js';
import { Logger } from './logger.js';
import { createSpawn, detectShellKind, resolveShell } from './spawn.js';
import { castArray } from './utils.js';

export type ConcurrentlyOptions = Omit<
    BaseConcurrentlyOptions,
    'abortSignal' | 'hide' | 'show' | 'shellKind' | 'spawn'
> & {
    // Logger options
    /**
     * Which command(s) should have their output hidden.
     */
    hide?: CommandIdentifier | CommandIdentifier[];

    /**
     * Which command(s) should have their output shown.
     * When set and non-empty, only these commands are shown (unless also listed in `hide`).
     */
    show?: CommandIdentifier | CommandIdentifier[];

    /**
     * The prefix format to use when logging a command's output.
     * Defaults to the command's index.
     */
    prefix?: string;

    /**
     * How many characters should a prefix have at most, used when the prefix format is `command`.
     */
    prefixLength?: number;

    /**
     * Pads short prefixes with spaces so that all prefixes have the same length.
     */
    padPrefix?: boolean;

    /**
     * Whether output should be formatted to include prefixes and whether "event" logs will be logged.
     */
    raw?: boolean;

    /**
     * Date format used when logging date/time.
     * @see https://www.unicode.org/reports/tr35/tr35-dates.html#Date_Field_Symbol_Table
     */
    timestampFormat?: string;

    // Input handling options
    defaultInputTarget?: CommandIdentifier;
    inputStream?: Readable;
    handleInput?: boolean;
    pauseInputStreamOnFinish?: boolean;

    // Restarting options
    /**
     * How much time in milliseconds to wait before restarting a command.
     *
     * @see RestartProcess
     */
    restartDelay?: RestartDelay;

    /**
     * How many times commands should be restarted when they exit with a failure.
     *
     * @see RestartProcess
     */
    restartTries?: number;

    // Process killing options
    /**
     * Once the first command exits with one of these statuses, kill other commands.
     * @see KillOthers
     */
    killOthersOn?: ProcessCloseCondition | ProcessCloseCondition[];

    /**
     * Signal to send to killed processes.
     */
    killSignal?: string;

    /**
     * How many milliseconds to wait before killing processes.
     */
    killTimeout?: number;

    // Timing options
    /**
     * Whether to output timing information for processes.
     *
     * @see LogTimings
     */
    timings?: boolean;

    /**
     * Reprint a command's stderr after it exits with a non-zero code.
     * Off by default, so successful and failing runs keep logging as they do today.
     */
    printFailingStderr?: boolean;

    /**
     * Clean up command(s) to execute before exiting concurrently.
     * These won't be prefixed and don't affect concurrently's exit code.
     */
    teardown?: readonly string[];

    /**
     * List of additional arguments passed that will get replaced in each command.
     * If not defined, no argument replacing will happen.
     */
    additionalArguments?: string[];

    /**
     * Shell executable used to run command strings.
     * When unset, uses the `npm_config_script_shell` env variable if present. Otherwise, falls back
     * to `cmd.exe` on Windows, and `/bin/sh` elsewhere.
     */
    shell?: string;
};

export function concurrently(
    commands: ConcurrentlyCommandInput[],
    options: Partial<ConcurrentlyOptions> = {},
) {
    assertNotRuntime(
        // When run via /snap/bin/node, process.execPath maps to the actual snap path, but it also sets
        // several SNAP_* env variables. If the snap is run directly via e.g. /snap/node/current/bin/node,
        // the issues don't happen and no env variables are set.
        !String(process.env.SNAP).startsWith('/snap'),
        'Snap',
        'Snap confinement can interfere with spawning child processes. See issue #584',
    );

    // To avoid empty strings from hiding the output of commands that don't have a name,
    // keep in the list of commands to hide only strings with some length.
    // This might happen through the CLI when no `--hide` argument is specified, for example.
    // Same filter applies to `--show`.
    const hide = castArray(options.hide).filter((id) => id || id === 0);
    const show = castArray(options.show).filter((id) => id || id === 0);
    const logger =
        options.logger ||
        new Logger({
            hide,
            show,
            prefixFormat: options.prefix,
            commandLength: options.prefixLength,
            raw: options.raw,
            timestampFormat: options.timestampFormat,
        });

    if (options.prefixColors === false) {
        logger.toggleColors(false);
    }

    const abortController = new AbortController();
    const outputStream = options.outputStream || process.stdout;

    const resolvedShell = resolveShell(options.shell);
    const spawn = createSpawn(resolvedShell);
    return createConcurrently(commands, {
        maxProcesses: options.maxProcesses,
        raw: options.raw,
        successCondition: options.successCondition,
        cwd: options.cwd,
        spawn,
        hide,
        show,
        logger,
        outputStream,
        group: options.group,
        abortSignal: abortController.signal,
        controllers: [
            // LoggerPadding needs to run before any other controllers that might output something
            ...(options.padPrefix ? [new LoggerPadding({ logger })] : []),
            new LogError({ logger }),
            new LogOutput({ logger }),
            new LogExit({ logger, printFailingStderr: options.printFailingStderr }),
            new InputHandler({
                logger,
                defaultInputTarget: options.defaultInputTarget,
                inputStream:
                    options.inputStream || (options.handleInput ? process.stdin : undefined),
                pauseInputStreamOnFinish: options.pauseInputStreamOnFinish,
            }),
            new KillOnSignal({ process, abortController }),
            new RestartProcess({
                logger,
                delay: options.restartDelay,
                tries: options.restartTries,
            }),
            new KillOthers({
                logger,
                conditions: options.killOthersOn || [],
                timeoutMs: options.killTimeout,
                killSignal: options.killSignal,
                abortController,
            }),
            new OutputErrorHandler({ abortController, outputStream }),
            new LogTimings({
                logger: options.timings ? logger : undefined,
                timestampFormat: options.timestampFormat,
            }),
            new Teardown({ logger, spawn, commands: options.teardown || [] }),
        ],
        prefixColors: options.prefixColors || [],
        additionalArguments: options.additionalArguments,
        shellKind: detectShellKind(resolvedShell),
    });
}

// Export all flow controllers, types, and the main concurrently function,
// so that 3rd-parties can use them however they want

// Main
export default concurrently;
export { ConcurrentlyCommandInput, ConcurrentlyResult, createConcurrently, Logger };

// Command specific
export { CloseEvent, Command, CommandIdentifier, TimerEvent };

// Flow controllers
export {
    FlowController,
    InputHandler,
    KillOnSignal,
    KillOthers,
    LogError,
    LogExit,
    LogOutput,
    LogTimings,
    RestartProcess,
};
