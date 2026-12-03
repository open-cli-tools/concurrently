import chalk, { Chalk, ChalkInstance } from 'chalk';
import Rx from 'rxjs';

import { Command, CommandIdentifier } from './command.js';
import { DateFormatter } from './date-format.js';
import * as defaults from './defaults.js';
import { shouldHideCommand, splitOutsideParens } from './utils.js';

const defaultChalk = chalk;
const noColorChalk = new Chalk({ level: 0 });

const HEX_PATTERN = /^#[0-9A-Fa-f]{3,6}$/;

const COLOR_OPEN = '{color}';
const COLOR_CLOSE = '{/color}';
export const COLOR_MARKER_RE = /\{\/?color\}/g;

/**
 * Applies a single color segment to a chalk instance.
 * Handles: function calls (hex, bgHex, rgb, bgRgb, ansi256, bgAnsi256, etc.),
 * shorthands (#HEX, bg#HEX), and named colors/modifiers.
 */
function applySegment(color: ChalkInstance, segment: string): ChalkInstance | undefined {
    // Function call: name(args) - handles chalk color functions
    const fnMatch = segment.match(/^(\w+)\((.+)\)$/);
    if (fnMatch) {
        const [, fnName, argsStr] = fnMatch;
        const args = argsStr.split(',').map((a) => {
            const t = a.trim();
            return /^\d+$/.test(t) ? parseInt(t, 10) : t;
        });

        // Explicit function calls for known chalk color functions
        switch (fnName) {
            case 'rgb':
                return color.rgb(args[0] as number, args[1] as number, args[2] as number);
            case 'bgRgb':
                return color.bgRgb(args[0] as number, args[1] as number, args[2] as number);
            case 'hex':
                if (!HEX_PATTERN.test(args[0] as string)) return undefined;
                return color.hex(args[0] as string);
            case 'bgHex':
                if (!HEX_PATTERN.test(args[0] as string)) return undefined;
                return color.bgHex(args[0] as string);
            case 'ansi256':
                return color.ansi256(args[0] as number);
            case 'bgAnsi256':
                return color.bgAnsi256(args[0] as number);
            default:
                return undefined;
        }
    }

    // Shorthands
    if (segment.startsWith('bg#')) return color.bgHex(segment.slice(2));
    if (segment.startsWith('#')) return color.hex(segment);

    // Property: black, bold, dim, etc.
    return (color as unknown as Record<string, ChalkInstance>)[segment] ?? undefined;
}

/**
 * Applies a color string to chalk, supporting chained colors and modifiers.
 * Returns undefined if any segment is invalid (triggers fallback to default).
 */
function applyColor(chalkInstance: ChalkInstance, colorString: string): ChalkInstance | undefined {
    const segments = splitOutsideParens(colorString, '.');
    if (segments.length === 0) return undefined;

    let color: ChalkInstance = chalkInstance;
    for (const segment of segments) {
        const next = applySegment(color, segment);
        if (!next) return undefined;
        color = next;
    }
    return color;
}

export interface LoggerOutput {
    /** If undefined, the output is global. */
    command: Command | undefined;
    text: string;
}

export class Logger {
    private readonly hide: CommandIdentifier[];
    private readonly show: CommandIdentifier[];
    private readonly raw: boolean;
    private readonly prefixFormat?: string;
    private readonly commandLength: number;
    private readonly dateFormatter: DateFormatter;

    private chalk = defaultChalk;

    /**
     * How many characters should a prefix have.
     * Prefixes shorter than this will be padded with spaces to the right.
     */
    private prefixLength = 0;

    /**
     * Whether the process is shutting down, e.g. because the user sent a signal
     * such as Ctrl-C. While shutting down, event logs are silenced: commands are
     * expected to exit, so logging about it is noise — and those late lines can
     * land on the shell prompt once the terminal is reclaimed.
     *
     * @see https://github.com/open-cli-tools/concurrently/issues/255
     */
    private shuttingDown = false;

    /**
     * Last character emitted, and from which command.
     * If `undefined`, then nothing has been logged yet.
     */
    private lastWrite?: { command: Command | undefined; char: string };

    /**
     * Observable that emits when there's been output logged.
     */
    readonly output = new Rx.Subject<LoggerOutput>();

    constructor({
        hide,
        show,
        prefixFormat,
        commandLength,
        raw = false,
        timestampFormat,
    }: {
        /**
         * Which commands should have their output hidden.
         */
        hide?: CommandIdentifier[];

        /**
         * Which commands should have their output shown.
         * When set and non-empty, only these commands are shown (unless also listed in `hide`).
         */
        show?: CommandIdentifier[];

        /**
         * Whether output should be formatted to include prefixes and whether "event" logs will be
         * logged.
         */
        raw?: boolean;

        /**
         * The prefix format to use when logging a command's output.
         * Defaults to the command's index.
         */
        prefixFormat?: string;

        /**
         * How many characters should a prefix have at most when the format is `command`.
         */
        commandLength?: number;

        /**
         * Date format used when logging date/time.
         * @see https://www.unicode.org/reports/tr35/tr35-dates.html#Date_Field_Symbol_Table
         */
        timestampFormat?: string;
    }) {
        this.hide = (hide || []).map(String);
        this.show = (show || []).map(String);
        this.raw = raw;
        this.prefixFormat = prefixFormat;
        this.commandLength = commandLength || defaults.prefixLength;
        this.dateFormatter = new DateFormatter(timestampFormat || defaults.timestampFormat);
    }

    /**
     * Toggles colors on/off globally.
     */
    toggleColors(on: boolean) {
        this.chalk = on ? defaultChalk : noColorChalk;
    }

    /**
     * Whether the process is shutting down.
     * @see {@link Logger.shuttingDown}
     */
    get isShuttingDown() {
        return this.shuttingDown;
    }

    /**
     * Marks the process as shutting down, silencing further event logs.
     */
    setShuttingDown() {
        this.shuttingDown = true;
    }

    private shortenText(text: string) {
        if (!text || text.length <= this.commandLength) {
            return text;
        }

        const ellipsis = '..';
        const prefixLength = this.commandLength - ellipsis.length;
        const endLength = Math.floor(prefixLength / 2);
        const beginningLength = prefixLength - endLength;

        const beginning = text.slice(0, beginningLength);
        const end = text.slice(text.length - endLength, text.length);
        return beginning + ellipsis + end;
    }

    private getPrefixesFor(command: Command): Record<string, string> {
        return {
            // When there's limited concurrency, the PID might not be immediately available,
            // so avoid the string 'undefined' from becoming a prefix
            pid: command.pid != null ? String(command.pid) : '',
            index: String(command.index),
            name: command.name,
            command: this.shortenText(command.command),
            time: this.dateFormatter.format(new Date()),
        };
    }

    getPrefixContent(
        command: Command,
    ): { type: 'default' | 'template'; value: string } | undefined {
        const prefix = this.prefixFormat || (command.name ? 'name' : 'index');
        if (prefix === 'none') {
            return;
        }

        const prefixes = this.getPrefixesFor(command);
        if (Object.keys(prefixes).includes(prefix)) {
            return { type: 'default', value: prefixes[prefix] };
        }

        // Replace all placeholders in a single pass, and with a function, so that the replaced values
        // are used as is, even if they contain placeholders or replacement patterns such as `$$`.
        const value = prefix.replace(/\{(\w+)\}/g, (placeholder, key: string) =>
            Object.hasOwn(prefixes, key) ? prefixes[key] : placeholder,
        );
        return { type: 'template', value };
    }

    getPrefix(command: Command): string {
        const content = this.getPrefixContent(command);
        if (!content) {
            return '';
        }

        const visibleLength = content.value.replace(COLOR_MARKER_RE, '').length;
        const padding = ' '.repeat(Math.max(0, this.prefixLength - visibleLength));
        return content.type === 'template'
            ? content.value + padding
            : `[${content.value}${padding}]`;
    }

    setPrefixLength(length: number) {
        this.prefixLength = length;
    }

    colorText(command: Command, text: string) {
        const prefixColor = command.prefixColor ?? '';
        const defaultColor = applyColor(this.chalk, defaults.prefixColors) ?? this.chalk.reset;
        const color = applyColor(this.chalk, prefixColor) ?? defaultColor;

        // Segment the text around `{color}` / `{/color}` markers and only apply `color`
        // inside opened regions. If either marker is missing, it's implicitly added to
        // the start or end respectively — so a marker-free input stays fully colored,
        // preserving backward compatibility.
        let normalized = text;
        if (!normalized.includes(COLOR_OPEN)) normalized = COLOR_OPEN + normalized;
        if (!normalized.includes(COLOR_CLOSE)) normalized = normalized + COLOR_CLOSE;

        let output = '';
        let rest = normalized;
        let inColorRegion = false;
        while (rest.length > 0) {
            const marker = inColorRegion ? COLOR_CLOSE : COLOR_OPEN;
            const idx = rest.indexOf(marker);
            if (idx === -1) {
                // Tail after the last closing marker: normalization guarantees a
                // `{/color}` exists, so once opened a region always finds its close —
                // reaching here implies `inColorRegion` is false and the tail is plain.
                output += rest;
                break;
            }
            const segment = rest.slice(0, idx);
            output += inColorRegion ? color(segment) : segment;
            rest = rest.slice(idx + marker.length);
            inColorRegion = !inColorRegion;
        }
        return output;
    }

    /**
     * Logs an event for a command (e.g. start, stop).
     *
     * If raw mode is on, or the process is shutting down, then nothing is logged.
     */
    logCommandEvent(text: string, command: Command) {
        if (this.raw || this.shuttingDown) {
            return;
        }

        // Last write was from this command, but it didn't end with a line feed.
        // Prepend one, otherwise the event's text will be concatenated to that write.
        // A line feed is otherwise inserted anyway.
        let prefix = '';
        if (this.lastWrite?.command === command && this.lastWrite.char !== '\n') {
            prefix = '\n';
        }
        this.logCommandText(`${prefix}${this.chalk.reset(text)}\n`, command);
    }

    logCommandText(text: string, command: Command) {
        if (shouldHideCommand(command, this.hide, this.show)) {
            return;
        }

        const prefix = this.colorText(command, this.getPrefix(command));
        return this.log(prefix + (prefix ? ' ' : ''), text, command);
    }

    /**
     * Logs a global event (e.g. sending signals to processes).
     *
     * If raw mode is on, or the process is shutting down, then nothing is logged.
     */
    logGlobalEvent(text: string) {
        if (this.raw || this.shuttingDown) {
            return;
        }

        this.log(`${this.chalk.reset('-->')} `, `${this.chalk.reset(text)}\n`);
    }

    /**
     * Logs a table from an input object array, like `console.table`.
     *
     * Each row is a single input item, and they are presented in the input order.
     */
    logTable(tableContents: Record<string, unknown>[]) {
        // For now, can only print array tables with some content.
        if (
            this.raw ||
            this.shuttingDown ||
            !Array.isArray(tableContents) ||
            !tableContents.length
        ) {
            return;
        }

        let nextColIndex = 0;
        const headers: Record<string, { index: number; length: number }> = {};
        const contentRows = tableContents.map((row) => {
            const rowContents: string[] = [];
            Object.keys(row).forEach((col) => {
                if (!headers[col]) {
                    headers[col] = {
                        index: nextColIndex++,
                        length: col.length,
                    };
                }

                const colIndex = headers[col].index;
                const formattedValue = String(row[col] == null ? '' : row[col]);
                // Update the column length in case this rows value is longer than the previous length for the column.
                headers[col].length = Math.max(formattedValue.length, headers[col].length);
                rowContents[colIndex] = formattedValue;
                return rowContents;
            });
            return rowContents;
        });

        const headersFormatted = Object.keys(headers).map((header) =>
            header.padEnd(headers[header].length, ' '),
        );

        if (!headersFormatted.length) {
            // No columns exist.
            return;
        }

        const borderRowFormatted = headersFormatted.map((header) => '─'.padEnd(header.length, '─'));

        this.logGlobalEvent(`┌─${borderRowFormatted.join('─┬─')}─┐`);
        this.logGlobalEvent(`│ ${headersFormatted.join(' │ ')} │`);
        this.logGlobalEvent(`├─${borderRowFormatted.join('─┼─')}─┤`);

        contentRows.forEach((contentRow) => {
            const contentRowFormatted = headersFormatted.map((header, colIndex) => {
                // If the table was expanded after this row was processed, it won't have this column.
                // Use an empty string in this case.
                const col = contentRow[colIndex] || '';
                return col.padEnd(header.length, ' ');
            });
            this.logGlobalEvent(`│ ${contentRowFormatted.join(' │ ')} │`);
        });

        this.logGlobalEvent(`└─${borderRowFormatted.join('─┴─')}─┘`);
    }

    log(prefix: string, text: string, command?: Command) {
        if (this.raw) {
            return this.emit(command, text);
        }

        // #70 - replace some ANSI code that would impact clearing lines
        text = text.replace(/\u2026/g, '...');

        // This write's interrupting another command, emit a line feed to start clean.
        if (this.lastWrite && this.lastWrite.command !== command && this.lastWrite.char !== '\n') {
            this.emit(this.lastWrite.command, '\n');
        }

        const textToWrite =
            // Clean lines should emit a prefix
            (!this.lastWrite || this.lastWrite.char === '\n' ? prefix : '') +
            // Make sure to emit a prefix at each line break
            text.replaceAll('\n', (lf, i) => lf + (text[i + 1] ? prefix : ''));
        this.emit(command, textToWrite);
    }

    emit(command: Command | undefined, text: string) {
        this.lastWrite = { command, char: text[text.length - 1] };
        this.output.next({ command, text });
    }
}
