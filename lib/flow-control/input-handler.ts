import { Readable, Writable } from 'node:stream';

import Rx from 'rxjs';
import { map } from 'rxjs/operators';

import { Command, CommandIdentifier } from '../command.js';
import * as defaults from '../defaults.js';
import { Logger } from '../logger.js';
import { FlowController } from './flow-controller.js';

/**
 * Sends input from concurrently through to commands.
 *
 * Input can start with a command identifier, in which case it will be sent to that specific command.
 * For instance, `0:bla` will send `bla` to command at index `0`, and `server:stop` will send `stop`
 * to command with name `server`. Names may contain colons; the longest matching one wins,
 * so `build:js:rs` sends `rs` to command with name `build:js`.
 *
 * If the input doesn't start with a command identifier, it is then always sent to the default target.
 */
export class InputHandler implements FlowController {
    private readonly logger: Logger;
    private readonly defaultInputTarget: CommandIdentifier;
    private readonly inputStream?: Readable;
    private readonly pauseInputStreamOnFinish: boolean;
    private readonly handledStdins = new WeakSet<Writable>();

    constructor({
        defaultInputTarget,
        inputStream,
        pauseInputStreamOnFinish,
        logger,
    }: {
        inputStream?: Readable;
        logger: Logger;
        defaultInputTarget?: CommandIdentifier;
        pauseInputStreamOnFinish?: boolean;
    }) {
        this.logger = logger;
        this.defaultInputTarget = defaultInputTarget || defaults.defaultInputTarget;
        this.inputStream = inputStream;
        this.pauseInputStreamOnFinish = pauseInputStreamOnFinish !== false;
    }

    handle(commands: Command[]): {
        commands: Command[];
        onFinish?: () => void | undefined;
    } {
        const { inputStream } = this;
        if (!inputStream) {
            return { commands };
        }

        const commandsMap = new Map<string, Command>();
        for (const command of commands) {
            commandsMap.set(command.index.toString(), command);
            if (command.name) {
                commandsMap.set(command.name, command);
            }
        }

        // Longest first, so that a name like `build:js` wins over `build`
        const targets = [...commandsMap.keys()].sort((a, b) => b.length - a.length);

        Rx.fromEvent(inputStream, 'data')
            .pipe(map((data) => String(data)))
            .subscribe((data) => {
                let target = targets.find(
                    (name) => data.startsWith(`${name}:`) && data.length > name.length + 1,
                );
                let command: Command | undefined;
                let input: string;

                if (target !== undefined) {
                    command = commandsMap.get(target);
                    input = data.slice(target.length + 1);
                } else {
                    // If `target` does not match a registered command,
                    // fallback to `defaultInputTarget` and forward the whole input data
                    target = this.defaultInputTarget.toString();
                    command = commandsMap.get(target);
                    input = data;
                }

                if (command?.stdin) {
                    this.write(command, command.stdin, input);
                } else {
                    this.logger.logGlobalEvent(
                        `Unable to find command "${target}", or it has no stdin open\n`,
                    );
                }
            });

        return {
            commands,
            onFinish: () => {
                if (this.pauseInputStreamOnFinish) {
                    // https://github.com/kimmobrunfeldt/concurrently/issues/252
                    inputStream.pause();
                }
            },
        };
    }

    /**
     * Writes input to a command's stdin.
     * A command that has closed its stdin, or is exiting, makes the write fail with EPIPE;
     * that is logged, rather than left as an unhandled error that crashes concurrently.
     */
    private write(command: Command, stdin: Writable, input: string) {
        if (!this.handledStdins.has(stdin)) {
            this.handledStdins.add(stdin);
            stdin.on('error', (error) => {
                this.logger.logGlobalEvent(
                    `Unable to send input to command "${command.name || command.index}": ${error.message}\n`,
                );
            });
        }
        stdin.write(input);
    }
}
