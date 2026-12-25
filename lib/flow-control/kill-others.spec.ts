import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createMockInstance } from '../__fixtures__/create-mock-instance.js';
import {
    createFakeCloseEvent,
    createFakeProcess,
    FakeCommand,
} from '../__fixtures__/fake-command.js';
import { ChildProcess, Command, KillProcess } from '../command.js';
import { Logger } from '../logger.js';
import { KillOthers, ProcessCloseCondition } from './kill-others.js';

let commands: FakeCommand[];
let logger: Logger;
let abortController: AbortController;
beforeEach(() => {
    commands = [new FakeCommand(), new FakeCommand()];
    logger = createMockInstance(Logger);
    abortController = new AbortController();
});

const createWithConditions = (
    conditions: ProcessCloseCondition[],
    opts?: { timeoutMs?: number; killSignal?: string },
) =>
    new KillOthers({
        logger,
        abortController,
        conditions,
        killSignal: undefined,
        ...opts,
    });

const assignProcess = (command: FakeCommand) => {
    const process = createFakeProcess(1);
    command.pid = process.pid;
    command.process = process;
};

const unassignProcess = (command: FakeCommand) => {
    command.pid = undefined;
    command.process = undefined;
};

it('returns same commands', () => {
    expect(createWithConditions(['success']).handle(commands)).toMatchObject({ commands });
    expect(createWithConditions(['failure']).handle(commands)).toMatchObject({ commands });
});

it('does not kill others if condition does not match', () => {
    createWithConditions(['failure']).handle(commands);
    assignProcess(commands[1]);
    commands[0].close.next(createFakeCloseEvent({ exitCode: 0 }));

    expect(logger.logGlobalEvent).not.toHaveBeenCalled();
    expect(commands[0].kill).not.toHaveBeenCalled();
    expect(commands[1].kill).not.toHaveBeenCalled();
});

describe.each(['success', 'failure'] as const)('on %s', (condition) => {
    const exitCode = condition === 'success' ? 0 : 1;
    const inversedCode = exitCode === 1 ? 0 : 1;

    it('kills other processes', () => {
        createWithConditions([condition]).handle(commands);
        assignProcess(commands[1]);
        commands[0].close.next(createFakeCloseEvent({ exitCode }));

        expect(logger.logGlobalEvent).toHaveBeenCalledExactlyOnceWith(
            'Sending SIGTERM to other processes..',
        );
        expect(commands[0].kill).not.toHaveBeenCalled();
        expect(commands[1].kill).toHaveBeenCalledWith(undefined);
    });

    it('kills other processes, with specified signal', () => {
        createWithConditions([condition], { killSignal: 'SIGKILL' }).handle(commands);
        assignProcess(commands[1]);
        commands[0].close.next(createFakeCloseEvent({ exitCode }));

        expect(logger.logGlobalEvent).toHaveBeenCalledExactlyOnceWith(
            'Sending SIGKILL to other processes..',
        );
        expect(commands[0].kill).not.toHaveBeenCalled();
        expect(commands[1].kill).toHaveBeenCalledWith('SIGKILL');
    });

    it('sends abort signal on condition match', () => {
        createWithConditions([condition]).handle(commands);
        commands[0].close.next(createFakeCloseEvent({ exitCode }));

        expect(abortController.signal.aborted).toBe(true);
    });

    it('does not send abort signal on condition mismatch', () => {
        createWithConditions([condition]).handle(commands);
        commands[0].close.next(createFakeCloseEvent({ exitCode: inversedCode }));

        expect(abortController.signal.aborted).toBe(false);
    });
});

it('does nothing if called without conditions', () => {
    createWithConditions([]).handle(commands);
    commands[0].close.next(createFakeCloseEvent({ exitCode: 0 }));

    expect(logger.logGlobalEvent).not.toHaveBeenCalled();
    expect(commands[0].kill).not.toHaveBeenCalled();
    expect(commands[1].kill).not.toHaveBeenCalled();
});

it('does not try to kill processes already dead', () => {
    createWithConditions(['failure']).handle(commands);
    commands[0].close.next(createFakeCloseEvent({ exitCode: 1 }));

    expect(logger.logGlobalEvent).not.toHaveBeenCalled();
    expect(commands[0].kill).not.toHaveBeenCalled();
    expect(commands[1].kill).not.toHaveBeenCalled();
});

describe('when a process is still closing', () => {
    let killProcess: KillProcess;
    let processes: ChildProcess[];
    let startedCommands: Command[];
    beforeEach(() => {
        killProcess = vi.fn();
        processes = [];
        // The fake command's `kill()` does nothing, but here it matters what each process has received.
        startedCommands = [0, 1, 2].map((index) => {
            const spawn = () => (processes[index] = createFakeProcess(index + 1));
            const info = { index, name: '', command: 'foo' };
            const command = new Command(info, {}, spawn, killProcess);
            command.start();
            return command;
        });
    });

    it('does not send it the same signal again', () => {
        createWithConditions(['success']).handle(startedCommands);
        processes[0].emit('close', 0, null);
        processes[1].emit('close', 0, null);

        expect(vi.mocked(killProcess).mock.calls).toEqual([
            [2, undefined],
            [3, undefined],
        ]);
        expect(logger.logGlobalEvent).toHaveBeenCalledExactlyOnceWith(
            'Sending SIGTERM to other processes..',
        );
    });

    it('does not send a signal that something else has already sent', () => {
        createWithConditions(['success']).handle(startedCommands);
        startedCommands.forEach((command) => command.kill('SIGTERM'));
        vi.mocked(killProcess).mockClear();
        processes[0].emit('close', 0, null);

        expect(killProcess).not.toHaveBeenCalled();
        expect(logger.logGlobalEvent).not.toHaveBeenCalled();
    });

    it('sends the signal if the process has only received a different one', () => {
        createWithConditions(['success']).handle(startedCommands);
        startedCommands[1].kill('SIGINT');
        vi.mocked(killProcess).mockClear();
        processes[0].emit('close', 0, null);

        expect(killProcess).toHaveBeenCalledWith(2, undefined);
        expect(killProcess).toHaveBeenCalledWith(3, undefined);
    });

    it('sends the signal again if the command has restarted', () => {
        createWithConditions(['success']).handle(startedCommands);
        processes[0].emit('close', 0, null);
        processes[1].emit('close', null, 'SIGTERM');
        startedCommands[1].start();
        vi.mocked(killProcess).mockClear();
        processes[2].emit('close', 0, null);

        expect(killProcess).toHaveBeenCalledExactlyOnceWith(2, undefined);
        expect(logger.logGlobalEvent).toHaveBeenCalledTimes(2);
    });

    it('force kills it after a timeout, even if something else has sent the signal', () => {
        vi.useFakeTimers();

        createWithConditions(['success'], { timeoutMs: 500 }).handle(startedCommands);
        startedCommands.forEach((command) => command.kill('SIGTERM'));
        vi.mocked(killProcess).mockClear();
        processes[0].emit('close', 0, null);
        vi.advanceTimersByTime(500);

        expect(vi.mocked(killProcess).mock.calls).toEqual([
            [2, 'SIGKILL'],
            [3, 'SIGKILL'],
        ]);
        expect(logger.logGlobalEvent).toHaveBeenCalledExactlyOnceWith(
            'Sending SIGKILL to 2 processes..',
        );
    });
});

it('force kills misbehaving processes after a timeout', () => {
    vi.useFakeTimers();
    commands.push(new FakeCommand());

    createWithConditions(['failure'], { timeoutMs: 500 }).handle(commands);
    assignProcess(commands[1]);
    assignProcess(commands[2]);
    commands[2].kill = vi.fn(() => unassignProcess(commands[2]));
    commands[0].close.next(createFakeCloseEvent({ exitCode: 1 }));

    vi.advanceTimersByTime(500);

    expect(commands[1].kill).toHaveBeenCalledTimes(2);
    expect(commands[1].kill).toHaveBeenCalledWith('SIGKILL');
    expect(commands[2].kill).toHaveBeenCalledTimes(1);
});

it('does not report a force kill when all processes exit before the timeout', () => {
    vi.useFakeTimers();

    createWithConditions(['failure'], { timeoutMs: 500 }).handle(commands);
    assignProcess(commands[1]);
    commands[1].kill = vi.fn(() => unassignProcess(commands[1]));
    commands[0].close.next(createFakeCloseEvent({ exitCode: 1 }));

    vi.advanceTimersByTime(500);

    expect(commands[1].kill).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(logger.logGlobalEvent).toHaveBeenCalledExactlyOnceWith(
        'Sending SIGTERM to other processes..',
    );
});

it('does not keep the event loop alive while waiting to force kill', () => {
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    createWithConditions(['failure'], { timeoutMs: 60_000 }).handle(commands);
    assignProcess(commands[1]);
    commands[0].close.next(createFakeCloseEvent({ exitCode: 1 }));

    const timeout = setTimeoutSpy.mock.results.at(-1)?.value as NodeJS.Timeout;
    try {
        expect(timeout.hasRef()).toBe(false);
    } finally {
        clearTimeout(timeout);
        setTimeoutSpy.mockRestore();
    }
});
