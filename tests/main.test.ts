import { test, expect } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('bare commands and explicit help print usage successfully', async () => {
  for (const args of [[], ['auth'], ['calendars'], ['events'], ['--help'], ['auth', '--help'], ['help', 'events']]) {
    const child = Bun.spawn([process.execPath, 'src/main.ts', ...args], { stdout: 'pipe', stderr: 'pipe' });
    const [status, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(status, `${args.join(' ')}: ${stderr}`).toBe(0);
    expect(stdout).toContain('Usage: md');
    expect(stdout).toContain('Commands:');
    expect(stderr).toBe('');
    expect(stdout).not.toContain('(outputHelp)');
  }
});

test('invalid commands still fail with stderr in text and JSON modes', async () => {
  for (const json of [false, true]) {
    const child = Bun.spawn([process.execPath, 'src/main.ts', ...(json ? ['--json'] : []), 'not-a-command'], { stdout: 'pipe', stderr: 'pipe' });
    const [status, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(status).toBe(2);
    expect(stdout).toBe('');
    expect(stderr).not.toContain('(outputHelp)');
    if (json) expect(JSON.parse(stderr)).toMatchObject({ error: { code: 'invalid_input', status: 400 } });
    else expect(stderr).toContain('error:');
  }
});

test('CLI auth failures use exit 3 and stderr in both JSON and text modes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mmddyy-cli-output-'));
  try {
    for (const json of [true, false]) {
      const child = Bun.spawn([process.execPath, 'src/main.ts', '--server', 'http://127.0.0.1:8788', ...(json ? ['--json'] : []), 'whoami'], {
        env: { ...process.env, MMDDYY_CONFIG_DIR: directory }, stdout: 'pipe', stderr: 'pipe',
      });
      const [status, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
      expect(status, stderr).toBe(3);
      expect(stdout).toBe('');
      if (json) expect(JSON.parse(stderr)).toMatchObject({ error: { code: 'unauthorized', status: 401, recovery: { signup_url: 'http://127.0.0.1:8788/signup' } } });
      else { expect(stderr).toContain('Create an account'); expect(stderr).toMatch(/auth\s+login/); }
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('delivery and occurrence commands expose their required inputs', async () => {
  for (const [group, command, flag] of [['calendars', 'export', '--output'], ['subscriptions', 'create', '--calendar'], ['integrations', 'google', '--ics-removed'], ['occurrences', 'update', '--previous-revision']]) {
    const child = Bun.spawn([process.execPath, 'src/main.ts', group!, command!, '--help'], { stdout: 'pipe', stderr: 'pipe' });
    const [status, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(status, stderr).toBe(0);
    expect(stdout).toContain(flag!);
  }
});

test('event creation sends one request with the origin, destinations and explicit location consent', async () => {
  const args = ['--json', 'events', 'create', '--calendar', 'staff', '--calendar-ids', 'staff, volunteers,attendees',
    '--title', 'Workshop', '--start', '2026-12-10T18:00', '--end', '2026-12-10T19:00', '--publish-location', 'false'];
  const script = `import { mock } from 'bun:test';
    mock.module(process.cwd() + '/src/client.ts', () => ({ connect: async () => {}, call: async (_store, name, input) => ({ data: { name, input } }) }));
    process.execArgv = [];
    process.argv = [process.execPath, 'src/main.ts', ...${JSON.stringify(args)}];
    await import(process.cwd() + '/src/main.ts');`;
  const child = Bun.spawn([process.execPath, '--eval', script], { stdout: 'pipe', stderr: 'pipe' });
  const [status, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  expect(status, stderr).toBe(0);
  expect(JSON.parse(stdout)).toMatchObject({ data: { name: 'create_event', input: {
    calendar_id: 'staff', calendar_ids: ['staff', 'volunteers', 'attendees'], publish_location: false,
  } } });
});

test('calendar export writes the requested file in JSON mode and preserves ICS bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mmddyy-export-'));
  try {
    const target = join(dir, 'Shared schedule.ics');
    const ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//mmddyy//EN\r\nEND:VCALENDAR\r\n';
    const args = ['--json', 'calendars', 'export', '--calendar', 'staff', '--output', target];
    const script = `import { mock } from 'bun:test';
      mock.module(process.cwd() + '/src/client.ts', () => ({
        connect: async () => {},
        call: async (_store, name, input) => {
          if (name !== 'export_calendar' || input.calendar_id !== 'staff') throw new Error('Incorrect calendar export request.');
          return {data: {ics: ${JSON.stringify(ics)}}};
        }
      }));
      process.execArgv = [];
      process.argv = [process.execPath, 'src/main.ts', ...${JSON.stringify(args)}];
      await import(process.cwd() + '/src/main.ts');`;
    const child = Bun.spawn([process.execPath, '--eval', script], { stdout: 'pipe', stderr: 'pipe' });
    const [exit, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(exit, stderr).toBe(0);
    expect(JSON.parse(stdout)).toEqual({ data: { path: target } });
    expect(await Bun.file(target).text()).toBe(ics);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('personal time CLI sends typed minutes, layout choices and the original occurrence', async () => {
  const args = ['--json', 'personal-time', 'set', '--calendar', 'shared', '--event', 'visit',
    '--original-start', '2026-12-10T10:00:00Z', '--prep-before', '15', '--travel-before', '30', '--prep-first', 'true'];
  const script = `import { mock } from 'bun:test';
    mock.module(process.cwd() + '/src/client.ts', () => ({ connect: async () => {}, call: async (_store, name, input) => ({ data: { name, input } }) }));
    process.execArgv = [];
    process.argv = [process.execPath, 'src/main.ts', ...${JSON.stringify(args)}];
    await import(process.cwd() + '/src/main.ts');`;
  const child = Bun.spawn([process.execPath, '--eval', script], { stdout: 'pipe', stderr: 'pipe' });
  const [status, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  expect(status, stderr).toBe(0);
  expect(JSON.parse(stdout).data).toEqual({ name: 'set_personal_time', input: {
    calendar_id: 'shared', event_id: 'visit', original_start: '2026-12-10T10:00:00Z',
    travel_before: 30, prep_before: 15, wrap_after: 0, travel_after: 0, prep_first: true, travel_first_after: false,
  } });
});

test('reminder commands carry IDs, dates, status and clear dates through the normal parser', async () => {
  const cases = [
    { args: ['reminders', 'create', '--title', 'Call dentist', '--due-date', '2026-12-10'], name: 'create_reminder', input: { title: 'Call dentist', due_date: '2026-12-10' } },
    { args: ['reminders', 'update', '--reminder', 'item', '--clear-due-date'], name: 'update_reminder', input: { reminder_id: 'item', due_date: null } },
    { args: ['reminders', 'list', '--status', 'completed'], name: 'list_reminders', input: { status: 'completed' } },
    { args: ['reminders', 'complete', '--reminder', 'item'], name: 'complete_reminder', input: { reminder_id: 'item' } },
    { args: ['reminders', 'reopen', '--reminder', 'item'], name: 'reopen_reminder', input: { reminder_id: 'item' } },
  ];
  for (const scenario of cases) {
    const script = `import { mock } from 'bun:test';
      mock.module(process.cwd() + '/src/client.ts', () => ({ connect: async () => {}, call: async (_store, name, input) => ({ data: { name, input } }) }));
      process.execArgv = [];
      process.argv = [process.execPath, 'src/main.ts', '--json', ...${JSON.stringify(scenario.args)}];
      await import(process.cwd() + '/src/main.ts');`;
    const child = Bun.spawn([process.execPath, '--eval', script], { stdout: 'pipe', stderr: 'pipe' });
    const [status, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(status, stderr).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ data: { name: scenario.name, input: scenario.input } });
  }
});

test('reminder date and status mistakes fail before authentication', async () => {
  for (const args of [
    ['reminders', 'create', '--title', 'Call', '--due-date', '0000-01-01'],
    ['reminders', 'create', '--title', 'Call', '--due-date', '2026-02-30'],
    ['reminders', 'list', '--status', 'pending'],
    ['reminders', 'update', '--reminder', 'item', '--due-date', '2026-12-10', '--clear-due-date'],
  ]) {
    const child = Bun.spawn([process.execPath, 'src/main.ts', '--json', ...args], { stdout: 'pipe', stderr: 'pipe' });
    const [status, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(status, stderr).toBe(2);
    expect(stdout).toBe('');
    expect(JSON.parse(stderr)).toMatchObject({ error: { code: 'invalid_input', status: 400 } });
  }
});
