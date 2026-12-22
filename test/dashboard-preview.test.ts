import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { dashboardScript } from '../src/dashboard/view.js';

it('starts the built preview with a synthetic inbox and the normal owner protections', async () => {
  const child = spawn(process.execPath, ['dist/cli/preview-dashboard.js', '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  try {
    const [output] = await Promise.race([
      once(child.stdout, 'data'),
      closed.then(() => { throw new Error('Dashboard preview exited before announcing its address.'); }),
    ]);
    const [, origin, token] = /Fake-store preview on (http:\/\/127\.0\.0\.1:\d+)\. Fixture key: (mro_\w+)/.exec(String(output)) ?? [];
    if (!origin || !token) throw new Error('Dashboard preview did not announce its fixture key.');

    expect((await fetch(origin + '/owner/api/state')).status).toBe(401);
    const login = await fetch(origin + '/owner/api/login', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    expect(login.status).toBe(200);
    const cookie = login.headers.getSetCookie()[0]!.split(';')[0]!;
    const page = await fetch(origin, { headers: { cookie } });
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(await page.text()).toContain(dashboardScript);

    const state = await (await fetch(origin + '/owner/api/state', { headers: { cookie } })).json() as {
      mailboxes: unknown[];
      clients: { name: string }[];
      grants: unknown[];
    };
    expect(state.mailboxes).toEqual([expect.objectContaining({ address: 'owner@example.com' })]);
    expect(state.clients.map(client => client.name)).toEqual(expect.arrayContaining(['research-laptop', 'planning-desktop']));
    expect(state.grants).toHaveLength(3);

    const change = await fetch(origin + '/owner/api/logout', {
      method: 'POST',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: '{}',
    });
    expect(change.status).toBe(403);
  } finally {
    child.kill();
    await closed;
  }
});
