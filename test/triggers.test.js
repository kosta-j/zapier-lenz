/* globals describe, it, expect, jest, beforeEach, afterEach */

const zapier = require('zapier-platform-core');

jest.mock('lenz-io', () => {
  const actual = jest.requireActual('lenz-io');
  return { ...actual, Lenz: jest.fn() };
});

const { Lenz: LenzClient } = require('lenz-io');
const App = require('../index');

const appTester = zapier.createAppTester(App);

function mockClient(page) {
  return { request: jest.fn().mockResolvedValue(page) };
}

describe('triggers.new_verification', () => {
  it('aliases check_id to id and verification_id for Zapier dedupe', async () => {
    const client = mockClient({
      items: [
        {
          check_id: 'ab12cd34',
          verifier: 'fact',
          status: 'completed',
          result: 'clean',
          created_at: '2026-07-14T12:00:00Z',
          completed_at: '2026-07-14T12:01:00Z',
          language: 'en',
        },
        {
          check_id: 'ef56gh78',
          verifier: 'fact',
          status: 'completed',
          result: 'issues_found',
          created_at: '2026-07-14T11:00:00Z',
          completed_at: '2026-07-14T11:02:00Z',
          language: 'en',
        },
      ],
      total: 2,
      page: 1,
      page_size: 100,
    });
    LenzClient.mockImplementation(() => client);

    const bundle = { authData: { access_token: 'lenz_good' } };
    const result = await appTester(App.triggers.new_verification.operation.perform, bundle);

    expect(result).toEqual([
      expect.objectContaining({
        id: 'ab12cd34',
        verification_id: 'ab12cd34',
        check_id: 'ab12cd34',
        result: 'clean',
        verdict: 'clean',
        modified_at: null,
      }),
      expect.objectContaining({
        id: 'ef56gh78',
        verification_id: 'ef56gh78',
        check_id: 'ef56gh78',
        result: 'issues_found',
        verdict: 'issues_found',
        modified_at: null,
      }),
    ]);
    expect(result[0]).not.toHaveProperty('completed_at');
  });

  it('asks GET /checks for completed checks with the largest page size (100)', async () => {
    const client = mockClient({ items: [], total: 0, page: 1, page_size: 100 });
    LenzClient.mockImplementation(() => client);

    await appTester(App.triggers.new_verification.operation.perform, {
      authData: { access_token: 'lenz_good' },
    });

    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        path: '/checks',
        query: { page: 1, page_size: 100, status: 'completed' },
      }),
    );
  });

  it('normalizes optional legacy output keys to empty strings / null', async () => {
    const client = mockClient({
      items: [
        {
          check_id: 'ab12cd34',
          verifier: 'fact',
          status: 'completed',
          result: 'clean',
          created_at: '2026-07-14T12:00:00Z',
          completed_at: '2026-07-15T00:05:00Z',
          language: 'en',
        },
      ],
      total: 1,
      page: 1,
      page_size: 100,
    });
    LenzClient.mockImplementation(() => client);

    const [row] = await appTester(App.triggers.new_verification.operation.perform, {
      authData: { access_token: 'lenz_good' },
    });

    expect(row).toMatchObject({
      id: 'ab12cd34',
      verification_id: 'ab12cd34',
      claim: '',
      key_finding: '',
      executive_summary: '',
      suggested_rewrite: '',
      url: '',
      lenz_score: null,
      modified_at: '2026-07-15T00:05:00Z',
    });
    expect(row).not.toHaveProperty('completed_at');
  });

  it('returns an empty array when there are no checks yet', async () => {
    const client = mockClient({ items: [], total: 0, page: 1, page_size: 100 });
    LenzClient.mockImplementation(() => client);

    const bundle = { authData: { access_token: 'lenz_good' } };
    const result = await appTester(App.triggers.new_verification.operation.perform, bundle);

    expect(result).toEqual([]);
  });
});

describe('triggers.new_verification on the wire', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('requests GET /api/v1/checks?page=1&page_size=100&status=completed', async () => {
    const actual = jest.requireActual('lenz-io');
    LenzClient.mockImplementation((opts) => new actual.Lenz(opts));

    const spy = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ items: [], total: 0, page: 1, page_size: 100 }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-lenz-api-version': '2026-10-11' },
      }),
    );
    globalThis.fetch = spy;

    await appTester(App.triggers.new_verification.operation.perform, {
      authData: { access_token: 'lenz_good' },
    });

    expect(spy).toHaveBeenCalled();
    const url = new URL(spy.mock.calls[0][0]);
    expect(url.pathname).toBe('/api/v1/checks');
    expect(url.searchParams.get('page_size')).toBe('100');
    expect(url.searchParams.get('page')).toBe('1');
    expect(url.searchParams.get('status')).toBe('completed');
  });
});
