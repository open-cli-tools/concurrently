# Command Shortcuts

Package managers that execute scripts from a `package.json` / `package.json5` or `deno.(json|jsonc)` file can be shortened when in concurrently.<br/>
The following are supported:

| Syntax          | Expands to            |
| --------------- | --------------------- |
| `npm:<script>`  | `npm run <script>`    |
| `pnpm:<script>` | `pnpm run <script>`   |
| `yarn:<script>` | `yarn run <script>`   |
| `bun:<script>`  | `bun run <script>`    |
| `node:<script>` | `node --run <script>` |
| `deno:<script>` | `deno task <script>`  |

> [!NOTE]
>
> `node --run` is only available from [Node 22 onwards](https://nodejs.org/en/blog/announcements/v22-release-announce#running-packagejson-scripts).

For example, given the following `package.json` contents:

```jsonc
{
  // ...
  "scripts": {
    "lint:js": "...",
    "lint:ts": "...",
    "lint:fix:js": "...",
    "lint:fix:ts": "...",
    // ...
  },
  // ...
}
```

It's possible to run some of these with the following command line:

```bash
$ concurrently 'pnpm:lint:js'
# Is equivalent to
$ concurrently -n lint:js 'pnpm run lint:js'
```

Note that the command automatically receives a name equal to the script name.

If you have several scripts with similar name patterns, you can use the `*` wildcard to run all of them at once.<br/>
The spawned commands will receive names set to whatever the `*` wildcard matched.

```bash
$ concurrently 'npm:lint:fix:*'
# is equivalent to
$ concurrently -n js,ts 'npm run lint:fix:js' 'npm run lint:fix:ts'
```

If you specify a command name when using wildcards, it'll be a prefix of what the `*` wildcard matched:

```bash
$ concurrently -n fix: 'npm:lint:fix:*'
# is equivalent to
$ concurrently -n fix:js,fix:ts 'npm run lint:fix:js' 'npm run lint:fix:ts'
```

Filtering out commands matched by wildcard is also possible. Do this with by including `(!<some pattern>)` in the command line:

```bash
$ concurrently 'yarn:lint:*(!fix)'
# is equivalent to
$ concurrently -n js,ts 'yarn run lint:js' 'yarn run lint:ts'
```

> [!NOTE]
> If you use this syntax with double quotes (`"`), bash and other shells might fail
> parsing it. You'll need to escape the `!`, or use single quote (`'`) instead.<br/>
> See [here](https://serverfault.com/a/208266/160539) for more information.

## File wildcards

It's also possible to run a command once for each file that matches a wildcard.<br/>
To do so, write the wildcard as `*(!<some pattern>)`, which leaves out the files whose name matches the pattern.
For example, given a directory with `webpack.config.base.js`, `webpack.config.dev.js` and `webpack.config.prod.js`:

```bash
$ concurrently 'webpack --config webpack.config.*(!base).js'
# is equivalent to
$ concurrently -n dev,prod 'webpack --config webpack.config.dev.js' 'webpack --config webpack.config.prod.js'
```

If there's nothing to leave out, use an empty pattern:

```bash
$ concurrently 'webpack --config webpack.config.*(!).js'
# is equivalent to
$ concurrently -n base,dev,prod 'webpack --config webpack.config.base.js' 'webpack --config webpack.config.dev.js' 'webpack --config webpack.config.prod.js'
```

Directories can be matched too, in which case only those containing the rest of the path are used:

```bash
$ concurrently 'tsc -p packages/*(!legacy)/tsconfig.json'
# is equivalent to
$ concurrently -n client,server 'tsc -p packages/client/tsconfig.json' 'tsc -p packages/server/tsconfig.json'
```

A few things to keep in mind:

- A `*` that isn't followed by `(!...)` is left for the shell to expand.
  For example, `eslint src/*.js` still runs ESLint only once, with all of the files.
- The commands are named the same way as with script wildcards: after what the wildcard matched, prefixed by the command's name, if it has one.
- The pattern is a regular expression, so `*(!base|dev)` leaves out both. It's tested against the whole name of the file or directory that the wildcard is in, but not against the rest of the path.
- Paths are relative to the directory that the command starts in. A `cd` in the command itself isn't taken into account.
- `bun run` followed by a path, such as `bun run scripts/*(!base).ts`, looks for matching scripts first, and then for files.
- If no files match, the command runs as it was written. Most shells will reject it with a syntax error.
- Files whose name starts with a `.` are only matched if the `.` is written before the wildcard, for example `.env.*(!local)`.
- Only the first file wildcard of each command is expanded, and its path can't contain quotes, other wildcards, variables or `~`.
  The pattern can't contain spaces or parentheses.
- Commands that use shell arithmetic (`$((...))`) or conditionals (`[[ ... ]]`) before the wildcard aren't expanded.
