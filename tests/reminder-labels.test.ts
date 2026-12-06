import { expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatOutput } from '../src/output';

async function run(args: string[]) {
  const script = `import { mock } from 'bun:test';
    mock.module(process.cwd() + '/src/client.ts', () => ({ connect: async () => {}, call: async (_store, name, input) => ({ data: { name, input } }) }));
    process.execArgv = [];
    process.argv = [process.execPath, 'src/main.ts', '--json', ...${JSON.stringify(args)}];
    await import(process.cwd() + '/src/main.ts');`;
  const child = Bun.spawn([process.execPath, '--eval', script], { stdout: 'pipe', stderr: 'pipe' });
  const [status, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { status, stdout, stderr };
}

test('reminder CLI accepts repeated labels and preserves omission versus explicit clearing', async () => {
  const create = await run(['reminders', 'create', '--title', 'Call', '--label', ' Work ', '--label', 'Health care']);
  expect(create.status, create.stderr).toBe(0);
  expect(JSON.parse(create.stdout).data.input.labels).toEqual(['Work', 'Health care']);
  const replacement = await run(['reminders', 'update', '--reminder', 'item', '--label', 'Home']);
  expect(replacement.status, replacement.stderr).toBe(0);
  expect(JSON.parse(replacement.stdout).data.input).toEqual({ reminder_id: 'item', labels: ['Home'] });
  const omitted = await run(['reminders', 'update', '--reminder', 'item', '--title', 'Renamed']);
  expect(omitted.status, omitted.stderr).toBe(0);
  expect(JSON.parse(omitted.stdout).data.input).toEqual({ reminder_id: 'item', title: 'Renamed' });
  const cleared = await run(['reminders', 'update', '--reminder', 'item', '--clear-labels']);
  expect(cleared.status, cleared.stderr).toBe(0);
  expect(JSON.parse(cleared.stdout).data.input).toEqual({ reminder_id: 'item', labels: [] });
});

test('JSON labels support explicit empty arrays and flag overrides', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mmddyy-label-input-'));
  try {
    const file = join(directory, 'reminder.json');
    await writeFile(file, JSON.stringify({ reminder_id: 'item', labels: ['From file'] }));
    const overridden = await run(['reminders', 'update', '--input', file, '--label', 'From flag']);
    expect(overridden.status, overridden.stderr).toBe(0);
    expect(JSON.parse(overridden.stdout).data.input.labels).toEqual(['From flag']);
    const clearedByFlag = await run(['reminders', 'update', '--input', file, '--clear-labels']);
    expect(clearedByFlag.status, clearedByFlag.stderr).toBe(0);
    expect(JSON.parse(clearedByFlag.stdout).data.input.labels).toEqual([]);
    await writeFile(file, JSON.stringify({ reminder_id: 'item', labels: [] }));
    const clearedByJson = await run(['reminders', 'update', '--input', file]);
    expect(clearedByJson.status, clearedByJson.stderr).toBe(0);
    expect(JSON.parse(clearedByJson.stdout).data.input.labels).toEqual([]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('invalid label input fails through the command parser before client dispatch', async () => {
  for (const labels of [[''], ['   '], ['Work,Home'], ['Work\nHome'], ['\tWork'], ['x'.repeat(41)], Array.from({ length: 13 }, (_, i) => `Label ${i}`)]) {
    const result = await run(['reminders', 'create', '--title', 'Call', ...labels.flatMap(label => ['--label', label])]);
    expect(result.status, result.stderr).toBe(2);
    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr)).toMatchObject({ error: { code: 'invalid_input', status: 400 } });
  }
  const conflict = await run(['reminders', 'update', '--reminder', 'item', '--label', 'Work', '--clear-labels']);
  expect(conflict.status).toBe(2);
  expect(JSON.parse(conflict.stderr).error.message).toContain('Choose --label or --clear-labels');
});

test('reminder list and detail output display all labels including spaced and Unicode names', () => {
  const reminder = { id: 'item', title: 'Call', due_date: null, completed_at: null, labels: ['Health care', '家庭'] };
  const options = { columns: 80, color: false };
  expect(formatOutput({ data: { reminders: [reminder] } }, 'list_reminders', options)).toContain('Labels: Health care, 家庭');
  expect(formatOutput({ data: reminder }, 'update_reminder', options)).toContain('Labels: Health care, 家庭');
  expect(formatOutput({ data: { ...reminder, labels: [] } }, 'update_reminder', options)).not.toContain('Labels:');
});
