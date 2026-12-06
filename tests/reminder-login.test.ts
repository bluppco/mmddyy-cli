import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('fresh login and reconnect request reminder consent and save only granted scopes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mmddyy-reminder-login-'));
  try {
    for (const reconnect of [false, true]) {
      // Isolate the loopback/browser mocks from the remaining auth and MCP tests.
      const script = `
        import { spyOn } from 'bun:test';
        import { Server } from 'node:http';
        let callback;
        spyOn(Server.prototype, 'listen').mockImplementation(function(_port, _host, ready) {
          callback = (request, response) => this.emit('request', request, response);
          ready();
          return this;
        });
        spyOn(Server.prototype, 'address').mockReturnValue({ port: 12345 });
        spyOn(Server.prototype, 'closeAllConnections').mockImplementation(() => {});
        spyOn(Server.prototype, 'close').mockImplementation(function(done) { done(); return this; });
        globalThis.fetch = async (url, init) => {
          if (String(url).endsWith('/oauth/register')) return Response.json({ client_id: 'client' });
          const form = new URLSearchParams(init.body);
          if (form.get('grant_type') !== 'authorization_code') throw new Error('Unexpected OAuth exchange.');
          return Response.json({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 900, scope: 'reminders:read' });
        };
        let requested;
        const writeError = process.stderr.write.bind(process.stderr);
        process.stderr.write = message => {
          if (!String(message).startsWith('Open this URL to sign in:')) return writeError(message);
          const authorize = new URL(String(message).trim().split('\\n').at(-1));
          requested = authorize.searchParams.get('scope').split(' ');
          const params = new URLSearchParams({ state: authorize.searchParams.get('state'), iss: authorize.origin, code: 'test-code' });
          const response = { setHeader() {}, writeHead() { return this; }, end() { return this; } };
          callback({ url: '/callback?' + params }, response);
          return true;
        };
        const { AuthStore, login } = await import(process.cwd() + '/src/auth.ts');
        const store = new AuthStore('https://mcp.mmddyy.app', ${JSON.stringify(directory)});
        if (${reconnect}) await store.locked(async (_state, save) => save({ origin: store.origin, client_id: 'old', access_token: 'old', refresh_token: 'old-refresh', expires_at: 0, scope: 'read write' }));
        await login(store, true);
        const saved = await store.locked(async state => state);
        console.log(JSON.stringify({ requested, saved }));
      `;
      const child = Bun.spawn([process.execPath, '--eval', script], { stdout: 'pipe', stderr: 'pipe' });
      const [status, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
      expect(status, stderr).toBe(0);
      const result = JSON.parse(stdout);
      expect(result.requested).toEqual(['read', 'write', 'sharing', 'profile', 'reminders:read', 'reminders:write']);
      expect(result.saved).toMatchObject({ access_token: 'new-access', scope: 'reminders:read' });
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
