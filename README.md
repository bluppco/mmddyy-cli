# mmddyy CLI

Calendars, events, teams, and sharing from your terminal or an MCP client.
Requires Node.js 22.12 or newer.

```sh
npm install -g @mmddyy/cli
md auth login
md calendars list
md events list
```

`auth login` opens mmddyy in your browser. Sign in and choose read, write, sharing,
profile, and reminder access. Profile access allows publishing selected calendars. Each connection has its own session; existing calendar roles still
apply. `--no-browser` prints the URL instead. The browser callback must reach the
CLI's loopback listener on the same machine.

New here? Choose **Create an account** on the connection page. After website
signup, you return to permission approval without entering your password again.
The connection expires after ten minutes; if it expires after signup, run
`md auth login` again and sign in with the account you just created.
Ordinary commands do not launch a browser or retry calendar operations after login.

```sh
md events create --calendar CALENDAR_ID --title 'Design review' \
  --start 2026-09-18T10:00 --end 2026-09-18T11:00 \
  --time-zone Asia/Kolkata --recurrence weekly
md events update --calendar CALENDAR_ID --event EVENT_ID --title 'Weekly review'
md invites create --calendar CALENDAR_ID --role viewer
md auth status
md auth logout
```

Use `--help` on any command to see its options. Command groups are `workspaces`,
`calendars`, `events`, `reminders`, `members`, and `invites`. `whoami` displays your account.
Workspaces support list/create; calendars support list/create/update. The remaining
commands mirror the application's event and sharing workflows.

`calendars list` prints every accessible calendar in server order, without a
selection prompt. Each entry includes its name, full copyable ID, group, role,
visibility, and time zone; default calendars are marked `(default)`:

```text
My calendar (default)
  ID: 6c21043b-e986-472b-ac91-6a8ec8d504af
  Group: Personal
  Role: owner
  Visibility: private
  Time zone: Asia/Calcutta
```

Entries are separated by a dim rule, capped at 48 columns and shortened to fit the
terminal. A single entry needs no separator. An empty list prints `No calendars found.`
Use `md --json calendars list` for the complete data, including internal fields.

Workspace, member, and invitation lists use the same stacked layout. For example,
`md workspaces list` prints:

```text
Personal
  ID: 35bc7702-3739-4e3d-a97a-2f87c14875ed
  Kind: personal
  Role: owner
```

Names are bold, labels and separators are dim, and IDs and links are cyan. Colors
are disabled for pipes, `TERM=dumb`, or when `NO_COLOR` is set. Prose wraps to the
terminal width (80 columns when unavailable), including Unicode text. IDs and URLs
are never truncated or split; exceptionally narrow terminals may wrap them visually.
Account/profile and event details use labelled fields, and successful deletions,
revocations, and connection changes print short confirmations. Numeric timestamps
in details and invitations are shown as readable UTC dates. `--json` always returns
the original complete response without colors or layout changes.

`events list` shows every saved event across all accessible calendars, grouped by
calendar and sorted by start date within each group. This includes past and future
events; repeating events appear once with their repeat rule. Dates and times use
each calendar's time zone, or `--time-zone` if supplied. Empty calendars are shown
with `No events.` Each event shows its title, time, optional location, notes and
recurrence, and stored series ID on separate lines. Multiline notes retain their
line breaks and wrap to the terminal width. Calendar groups have separators between them.

```sh
md events list
md events list --calendar "My calendar"
md events list --from 2026-09-19T00:00:00+05:30 --to 2026-09-26T00:00:00+05:30
```

`--calendar` accepts a name (case-insensitive) or full ID; omitting it lists every
calendar automatically. Duplicate names require an ID only when filtering to one
calendar. Supply both `--from` and `--to` to show occurrences in that range,
including each recurrence, instead of all saved events. Range ends are exclusive.

## Personal travel and prep time

Use the canonical event ID on any calendar where you can see the timed event. Even viewers can change their own durations. Each set command replaces all four durations and both order choices. Omitted durations are zero. To prepare before leaving, add `--prep-first true`. To travel before wrapping up, add `--travel-first-after true`.

```sh
md personal-time set --calendar CALENDAR_ID --event EVENT_ID --travel-before 30 --prep-before 15 --wrap-after 10
md personal-time get --calendar CALENDAR_ID --event EVENT_ID
md personal-time clear --calendar CALENDAR_ID --event EVENT_ID --original-start 2026-12-10T10:00:00Z
```

Use `--original-start` on a repeating event to set or read one occurrence. Set all durations to zero to skip that date, or clear the override to restore the series settings. Ranged listings include personal blocks. To include anonymous Busy entries in a snapshot, use `md calendars export --calendar CALENDAR_ID --include-personal-time true`. For an existing feed, use `md subscriptions update` with the same flags. Anyone with access to the destination can see those occupied times.

Dates and updates:

- Timed inputs are local ISO datetimes. Timezone defaults to the calendar timezone.
- All-day events use `--all-day` and date-only inputs. The end date is exclusive:
  September 18 alone means `--start 2026-09-18 --end 2026-09-19`.
- `--timed` changes an existing all-day event to a timed event; supply matching times.
- Recurrence is `none`, `daily`, or `weekly`. `--repeat-until` is inclusive.
- Updates preserve omitted fields. A series update or cancellation applies to every
  occurrence across its destinations. Use the stored event ID. Removing a placement
  removes the series only from the named calendar.
- View ranges are bounded by the calendar service. All upstream pages are followed.
- A create accepts `--request-id` for safe repetition of the same request. Supply
  your own stable ID when retrying after an uncertain result. Sharing-link creation
  has no idempotency guarantee and is never retried automatically.

## Scripts

`--json` writes a single `{ "data": ... }` object to stdout. Errors go to stderr
as `{ "error": { "code", "message", "status" } }`. Exit codes: 0 success,
1 operation/network failure, 2 invalid input, 3 sign-in required.

For `events list`, JSON without a calendar filter returns
`{ "data": { "calendars": [{ "calendar": { ... }, "events": [...] }] } }`.
A date range adds `from` and `to` to `data` and `occurrences` to each calendar
entry. With both `--calendar` and a date range, the existing
`{ "data": { "events": [...], "occurrences": [...] } }` response is preserved.
Without dates, a calendar filter uses the grouped response with one calendar.

Authentication errors also include `error.recovery` with `signup_url` and
`login_command`. These use your selected server. Permission denials and service
outages remain ordinary errors, without signup guidance.

`--input event.json` or `--input -` reads a JSON object using snake_case tool field
names. Explicit flags override file fields.

```sh
md --json events create --input event.json
md --server http://127.0.0.1:8788 auth login
```

`MMDDYY_SERVER` sets the default origin. `MMDDYY_CONFIG_DIR` overrides credential
storage. The default is `$XDG_CONFIG_HOME/mmddyy`, `~/.config/mmddyy`, or
`%APPDATA%/mmddyy` on Windows. Credentials are separated by server origin; on Unix,
directories are 0700 and files 0600. Refreshes use a cross-process lock and atomic
file replacement. Treat the directory as a secret; do not commit or share it.

## MCP

Remote clients connect to `https://mcp.mmddyy.app/mcp` and authorize in the browser.
For local stdio clients, sign in once with the CLI, then configure:

```json
{
  "mcpServers": {
    "mmddyy": { "command": "md", "args": ["mcp"] }
  }
}
```

Alternatively use `"command": "npx", "args": ["-y", "@mmddyy/cli", "mcp"]`.
The stdio server exposes the bundled tool definitions and forwards calls to the
hosted service. It starts even without credentials and returns signup/login
instructions as tool errors. Run `md auth login` in a terminal, then retry the
tool; the running server picks up the new credentials without a restart. It never
opens a browser automatically. Diagnostics use stderr only.
Disconnect apps at `https://mmddyy.app/connected-apps`. If renewal was interrupted,
run `auth login` again rather than retrying an expired connection indefinitely.

## Development

These private repositories must be checked out with the following sibling names:

```sh
git clone https://github.com/bluppco/mmddyy.app.git astro
git clone https://github.com/bluppco/mmddyy-mcp.git mcp
git clone https://github.com/bluppco/mmddyy-cli.git cli
```

Run `bun install --frozen-lockfile` in each directory before building.

Keep `cli/`, `mcp/`, and `astro/` as sibling directories. The build bundles shared
operation contracts from `../mcp/src/contracts.ts`; the published package has no
dependency on either sibling directory or on Bun at runtime.

```sh
bun install --frozen-lockfile
bun run check
bun run test
bun run build
npm pack
```

Use `node dist/main.js` during development. Deploy and verify the matching MCP
server before publishing a CLI release. Run resource-intensive checks serially.

## Handles and public profiles

Reconnect with `md auth login` to grant the new `profile` permission before changing existing handles or publishing calendars. Organization creation requires `--handle`.

```sh
md workspaces create --name Studio --handle studio-example --time-zone UTC
md account profile --handle mohit-example
md account profile --visibility public --published-calendar-ids calendar-id
md workspaces profile --workspace workspace-id --visibility public --published-calendar-ids calendar-one,calendar-two
md account profile --visibility private --published-calendar-ids ''
```

Visibility and selected calendar IDs must be sent together; JSON `--input` accepts `published_calendar_ids` as an array. Private is the default. Public HTML and Markdown live at `/@handle` and `/@handle.md` and expose ongoing and upcoming event titles, dates, times, cancellation status, and locations the creator explicitly publishes. Renaming releases the old handle immediately. Shared-in calendars cannot be published.

## One event across calendars

Create one event with several destinations using their calendar IDs. The original calendar holds its private notes. The creator controls shared details. Editors of each destination can remove its placement.

```sh
md events create --calendar staff --calendar-ids staff,volunteers,public \
  --title Workshop --start 2026-12-10T18:00 --end 2026-12-10T19:00
md events update --event EVENT_ID --start 2026-12-10T19:00 --end 2026-12-10T20:00
md events combined --from 2026-12-10T00:00:00Z --to 2026-12-11T00:00:00Z
md --json events combined
md events remove --calendar volunteers --event EVENT_ID
md events place --calendar volunteers --event EVENT_ID
md events notes --calendar staff --event EVENT_ID --notes 'Volunteer briefing at 17:00'
md events cancel --event EVENT_ID
md events unplaced
```

Combined output shows each occurrence once with the accessible destinations. Its default date range is the next 30 days in UTC. Combined JSON includes the series in `events` and their in-range `occurrences`. Match a series’ `calendar_ids` to the returned `calendars` for destination names and groups. The grouped `events list` JSON format is unchanged. Removal of the final placement puts the event in the creator’s unplaced list. The legacy `events delete` command removes the specified placement. Cancellation marks every remaining placement as canceled.

Use `--publish-location true` to let published profiles display an event’s shared location and `--publish-location false` to withdraw that consent. Both require the write and profile OAuth scopes. Leaving the setting out of an update preserves its value.

### Calendar subscriptions and Google delivery

`md calendars export --calendar CALENDAR_ID --output schedule.ics` writes a snapshot.
Importing that file receives no future updates. Omit `--output` to write iCalendar
content to stdout, or use `--json` for the structured result.

`md subscriptions create --calendar CALENDAR_ID` creates or replaces a private
read-only subscription URL. Keep the URL private. Refresh timing depends on the
receiving calendar app. Revoke it with `md subscriptions revoke --calendar CALENDAR_ID`.
Previously downloaded events can remain after revocation.

Inspect delivery with `md integrations status --calendar CALENDAR_ID`. Start Google
setup with `md integrations google --calendar CALENDAR_ID --action google-connect
--destination GOOGLE_CALENDAR_ID --ics-removed true --mode publish` and open the
returned consent URL in your browser. Remove existing subscriptions and imported
copies of the schedule from that destination before connecting. In a pilot with Google review enabled, choose `--mode
review` to preserve Google changes for an authorized mmddyy editor to approve.
Use `--mode private` in an enabled pilot to apply supported clean edits to events
you created from a Google destination with exclusive write access. Cancellations,
competing edits, and uncertain access require review. Status includes the reason
and both versions. Reconnect preserves the chosen mode. Publishing remains the default.
Use `google-reconnect --ics-removed true` or `google-disconnect` as the action to manage the connection.
Resolve a listed conflict with `--action google-resolve --conflict-id CONFLICT_ID
--choice local` or `--choice remote`.

Use `md occurrences update --calendar CALENDAR_ID --event SERIES_ID --original-start
ORIGINAL_DATE_OR_INSTANT --title TITLE` to change one occurrence. `md occurrences
delete` cancels one occurrence. For a previously changed occurrence, pass its current
`--previous-revision` from the event-list result. Keep the original start identifier
after moving an occurrence.

## Personal reminders

Authorize **Read your private reminders checklist** (`reminders:read`) and/or
**Create, edit, complete, reopen and delete your private reminders**
(`reminders:write`) during `md auth login`. Existing calendar grants require a new
login to grant reminder access. A write-only grant can mutate items by ID.

```sh
md reminders create --title 'Call dentist' --due-date 2026-12-10 --label Health --label 'Phone calls'
md reminders create --title 'Water plants' --due-date 2026-12-10 --recurrence weekly
md reminders list
md reminders list --status completed
md reminders list --status all
md reminders update --reminder REMINDER_ID --title 'Book checkup'
md reminders update --reminder REMINDER_ID --clear-due-date
md reminders update --reminder REMINDER_ID --label Personal --label Errands
md reminders update --reminder REMINDER_ID --clear-labels
md reminders complete --reminder REMINDER_ID
md reminders complete --reminder RECURRING_ID --occurrence-date 2026-12-10
md reminders update --reminder RECURRING_ID --recurrence none
md reminders reopen --reminder REMINDER_ID
md reminders delete --reminder REMINDER_ID
```

Each item belongs to your private account checklist. Due dates are optional calendar
dates in `YYYY-MM-DD` format. The default list shows open items with dated items
first. Use `--json` for the original response or `--input` for JSON input, including
`"due_date": null` to clear a date. Supply the same `--request-id` when retrying a
create. One-time completion and reopening set an explicit state and can be retried safely.

Use `--recurrence daily`, `weekly`, `monthly`, or `yearly` to repeat a dated reminder.
Completing it advances its due date by one occurrence and keeps it open. Pass its
displayed due date with `--occurrence-date` and retain that date when retrying.
A stale date returns a conflict without advancing the reminder. List reminders to
check the current due date after an uncertain reply. To undo a recurring check,
run `md reminders reopen --reminder ID --undo-completion TOKEN` with the listed
Undo completion value. To check it again after undo, include the listed
`--completion-revision TOKEN` with `--occurrence-date DATE`. Keep both values on retries. Use `--recurrence none` to stop
repeating. Text output shows the repeat frequency beside the current due date.

Repeat `--label` to add multiple private labels. An update replaces the whole label
list; omitting labels preserves it, and `--clear-labels` removes every label.
JSON input uses `"labels": ["Health", "Phone calls"]` or `"labels": []` to clear.
Explicit flags override JSON input. Labels are trimmed, case-insensitive duplicates
collapse to their first spelling, and each reminder supports up to 12 distinct
labels of 40 characters (UTF-16 units) each. Commas and control characters are
rejected. Text lists and reminder details show labels; `--json` includes the array.

Dated items appear in **All calendars → Agenda** on their due date. Earlier open
items appear under **Overdue** in today's Agenda. Web and iOS share the checklist.
