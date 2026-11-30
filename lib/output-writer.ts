import { Writable } from 'node:stream';

import Rx from 'rxjs';

import { Command } from './command.js';
import { fromSharedEvent } from './observables.js';

/**
 * Class responsible for actually writing output onto a writable stream.
 */
export class OutputWriter {
    private readonly outputStream: Writable;
    private readonly group: boolean;
    readonly buffers: string[][];
    activeCommandIndex = 0;

    readonly error: Rx.Observable<unknown>;
    private get errored() {
        return this.outputStream.errored;
    }

    constructor({
        outputStream,
        group,
        commands,
    }: {
        outputStream: Writable;
        group: boolean;
        commands: Command[];
    }) {
        this.outputStream = outputStream;
        this.ensureWritable();

        this.error = fromSharedEvent(this.outputStream, 'error');
        this.group = group;
        this.buffers = commands.map(() => []);

        if (this.group) {
            // A command's state can't tell whether it's done: it's also `exited` while waiting to be
            // restarted. Its close event is only emitted once it's done, so keep track of those.
            const closed = new Set<number>();
            Rx.merge(...commands.map((c) => c.close)).subscribe((command) => {
                closed.add(command.index);
                if (command.index !== this.activeCommandIndex) {
                    return;
                }
                for (let i = command.index + 1; i < commands.length; i++) {
                    this.activeCommandIndex = i;
                    this.flushBuffer(i);
                    if (!closed.has(i)) {
                        break;
                    }
                }
            });
        }
    }

    private ensureWritable() {
        if (this.errored) {
            throw new TypeError('outputStream is in errored state', { cause: this.errored });
        }
    }

    write(command: Command | undefined, text: string) {
        this.ensureWritable();
        if (this.group && command) {
            if (command.index <= this.activeCommandIndex) {
                this.outputStream.write(text);
            } else {
                this.buffers[command.index].push(text);
            }
        } else {
            // "global" logs (command=null) are output out of order
            this.outputStream.write(text);
        }
    }

    private flushBuffer(index: number) {
        if (!this.errored) {
            this.buffers[index].forEach((t) => this.outputStream.write(t));
        }
        this.buffers[index] = [];
    }
}
