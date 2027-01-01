import { StringDecoder } from 'node:string_decoder';

import { Command } from '../command.js';
import { Logger } from '../logger.js';
import { FlowController } from './flow-controller.js';

/**
 * Logs the exit code/signal of commands.
 * When `printFailingStderr` is set, a command that exits with a non-zero code also reprints
 * the stderr it produced, so a failure is readable after the other commands' output.
 */
export class LogExit implements FlowController {
    private readonly logger: Logger;
    private readonly printFailingStderr: boolean;

    constructor({
        logger,
        printFailingStderr = false,
    }: {
        logger: Logger;
        printFailingStderr?: boolean;
    }) {
        this.logger = logger;
        this.printFailingStderr = printFailingStderr;
    }

    handle(commands: Command[]) {
        commands.forEach((command) => {
            const stderr = this.printFailingStderr ? collectText(command.stderr) : undefined;
            command.close.subscribe(({ exitCode }) => {
                this.logger.logCommandEvent(
                    `${command.command} exited with code ${exitCode}`,
                    command,
                );
                if (stderr && exitCode !== 0 && exitCode !== '0') {
                    const text = stderr();
                    if (text) {
                        this.logger.logCommandText(
                            text.endsWith('\n') ? text : `${text}\n`,
                            command,
                        );
                    }
                }
            });
        });

        return { commands };
    }
}

function collectText(stream: Command['stderr']) {
    const decoder = new StringDecoder('utf8');
    let text = '';
    stream.subscribe((chunk) => {
        text += decoder.write(chunk);
    });
    return () => text + decoder.end();
}
