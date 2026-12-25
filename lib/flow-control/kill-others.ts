import { filter, map } from 'rxjs/operators';

import { Command } from '../command.js';
import { Logger } from '../logger.js';
import { castArray } from '../utils.js';
import { FlowController } from './flow-controller.js';

export type ProcessCloseCondition = 'failure' | 'success';

/**
 * Sends a SIGTERM signal to all commands when one of the commands exits with a matching condition.
 */
export class KillOthers implements FlowController {
    private readonly logger: Logger;
    private readonly abortController?: AbortController;
    private readonly conditions: ProcessCloseCondition[];
    private readonly killSignal: string | undefined;
    private readonly timeoutMs?: number;

    constructor({
        logger,
        abortController,
        conditions,
        killSignal,
        timeoutMs,
    }: {
        logger: Logger;
        abortController?: AbortController;
        conditions: ProcessCloseCondition | ProcessCloseCondition[];
        killSignal: string | undefined;
        timeoutMs?: number;
    }) {
        this.logger = logger;
        this.abortController = abortController;
        this.conditions = castArray(conditions);
        this.killSignal = killSignal;
        this.timeoutMs = timeoutMs;
    }

    handle(commands: Command[]) {
        const conditions = this.conditions.filter(
            (condition) => condition === 'failure' || condition === 'success',
        );

        if (!conditions.length) {
            return { commands };
        }

        const closeStates = commands.map((command) =>
            command.close.pipe(
                map(({ exitCode }) =>
                    exitCode === 0 ? ('success' as const) : ('failure' as const),
                ),
                filter((state) => conditions.includes(state)),
            ),
        );

        closeStates.forEach((closeState) =>
            closeState.subscribe(() => {
                this.abortController?.abort();

                const killSignal = this.killSignal || 'SIGTERM';
                const killableCommands = commands.filter((command) => Command.canKill(command));
                // A process that already got the signal may still be shutting down. Many programs
                // take a second one as a request to quit immediately, so don't send it again.
                const commandsToSignal = killableCommands.filter(
                    (command) => !command.sentSignals.has(killSignal),
                );
                if (commandsToSignal.length) {
                    this.logger.logGlobalEvent(`Sending ${killSignal} to other processes..`);
                    commandsToSignal.forEach((command) => command.kill(this.killSignal));
                }
                this.maybeForceKill(killableCommands);
            }),
        );

        return { commands };
    }

    private maybeForceKill(commands: Command[]) {
        // No need to force kill when the signal already is SIGKILL.
        if (!this.timeoutMs || this.killSignal === 'SIGKILL') {
            return;
        }

        setTimeout(() => {
            const killableCommands = commands.filter((command) => Command.canKill(command));
            if (killableCommands.length) {
                this.logger.logGlobalEvent(
                    `Sending SIGKILL to ${killableCommands.length} processes..`,
                );
                killableCommands.forEach((command) => command.kill('SIGKILL'));
            }
        }, this.timeoutMs).unref();
    }
}
