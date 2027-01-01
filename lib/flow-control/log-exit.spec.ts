import { Buffer } from 'node:buffer';

import { beforeEach, expect, it } from 'vitest';

import { createMockInstance } from '../__fixtures__/create-mock-instance.js';
import { createFakeCloseEvent, FakeCommand } from '../__fixtures__/fake-command.js';
import { Logger } from '../logger.js';
import { LogExit } from './log-exit.js';

let controller: LogExit;
let logger: Logger;
let commands: FakeCommand[];
beforeEach(() => {
    commands = [new FakeCommand(), new FakeCommand()];

    logger = createMockInstance(Logger);
    controller = new LogExit({ logger });
});

it('returns same commands', () => {
    expect(controller.handle(commands)).toMatchObject({ commands });
});

it('does not reprint stderr unless asked', () => {
    controller.handle(commands);
    commands[0].stderr.next(Buffer.from('boom'));
    commands[0].close.next(createFakeCloseEvent({ exitCode: 1, command: commands[0] }));

    expect(logger.logCommandText).not.toHaveBeenCalled();
});

it('reprints the stderr of a command that exits with a non-zero code', () => {
    controller = new LogExit({ logger, printFailingStderr: true });
    controller.handle(commands);
    commands[0].stderr.next(Buffer.from('boom'));
    commands[1].stderr.next(Buffer.from('ok'));

    commands[0].close.next(createFakeCloseEvent({ exitCode: 1, command: commands[0] }));
    commands[1].close.next(createFakeCloseEvent({ exitCode: 0, command: commands[1] }));

    expect(logger.logCommandText).toHaveBeenCalledTimes(1);
    expect(logger.logCommandText).toHaveBeenCalledWith('boom\n', commands[0]);
});

it('logs the close event of each command', () => {
    controller.handle(commands);

    commands[0].close.next(createFakeCloseEvent({ exitCode: 0 }));
    commands[1].close.next(createFakeCloseEvent({ exitCode: 'SIGTERM' }));

    expect(logger.logCommandEvent).toHaveBeenCalledTimes(2);
    expect(logger.logCommandEvent).toHaveBeenCalledWith(
        `${commands[0].command} exited with code 0`,
        commands[0],
    );
    expect(logger.logCommandEvent).toHaveBeenCalledWith(
        `${commands[1].command} exited with code SIGTERM`,
        commands[1],
    );
});
