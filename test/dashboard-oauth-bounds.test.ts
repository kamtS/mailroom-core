import { afterEach, expect, it, vi } from 'vitest';
import { postToken } from '../src/providers/gmail/oauth.js';
afterEach(() => vi.restoreAllMocks());

it('bounds token exchange time and does not propagate an upstream response body', async () => {
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    return new Response('private upstream error', { status: 502 });
  });
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  expect(await postToken('http://fake.local/token', {})).toEqual({ status: 502, body: {} });
  expect(timeout).toHaveBeenCalledWith(30_000); expect(fetchMock).toHaveBeenCalledOnce();
});

it('refuses a token response exceeding 64 KiB without retaining its data', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ access_token: 'x'.repeat(70_000) }), { status: 200 }));
  expect(await postToken('http://fake.local/token', {})).toEqual({ status: 200, body: {} });
});

it('surfaces network cancellation as an error without an upstream body', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => { init?.signal?.throwIfAborted(); throw new Error('unexpected'); });
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
  await expect(postToken('http://fake.local/token', {})).rejects.toThrow();
});
