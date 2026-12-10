import { CONTAINER_VERSION_DELETE_LIMIT, ContainerStore } from './container';
import ObjectVersionStore, { VERSION_PAGE_SIZE } from './object-version';

jest.mock('client', () => ({
  swift: {
    container: { showMetadata: jest.fn(), listObjectVersions: jest.fn() },
  },
}));
jest.mock('client/swift', () => ({}));
jest.mock('stores/root', () => ({}));
jest.mock('stores/project', () => ({}));
jest.mock('stores/skyline/features', () => ({}));
jest.mock('stores/freezer/swift-containers', () => ({}));

const container = 'test-container';
const name = 'a folder/café.txt';

beforeEach(() => {
  jest.resetAllMocks();
});

describe('Swift container versioning headers', () => {
  it.each([
    ['enabled', { 'x-versions-enabled': ' TRUE ' }, ''],
    ['suspended', { 'x-versions-enabled': 'false' }, ''],
    ['legacy', { 'x-versions-location': 'old%20archive' }, 'old archive'],
    ['legacy', { 'x-history-location': 'old%20history' }, 'old history'],
    ['none', { 'x-versions-enabled': '' }, ''],
    ['none', {}, ''],
  ])(
    'reads %s from HEAD headers %p',
    async (state, headers, legacyLocation) => {
      const store = new ContainerStore();
      const syncTo = '//realm/cluster/account/backup';
      store.client.showMetadata.mockResolvedValue({
        headers: { ...headers, 'x-container-sync-to': syncTo },
      });

      const info = { state, legacyLocation, syncTo };
      await expect(store.fetchVersioning(container)).resolves.toEqual(info);
      expect(store.client.showMetadata).toHaveBeenCalledWith(container);
      expect(store.versioningMap.get(container)).toEqual(info);
    }
  );
});

it('keeps exact-name versions across pages and advances past a null version ID', async () => {
  const firstPage = Array.from({ length: VERSION_PAGE_SIZE }, (_, index) => ({
    name,
    version_id: index === VERSION_PAGE_SIZE - 1 ? null : String(2000 - index),
  }));
  const exactMatch = { name, version_id: '1000' };
  const prefixMatches = Array.from(
    { length: VERSION_PAGE_SIZE - 1 },
    (_, index) => ({ name: `${name}.backup-${index}`, version_id: '999' })
  );
  const listObjectVersions = jest
    .fn()
    .mockResolvedValueOnce(firstPage)
    .mockResolvedValueOnce([exactMatch, ...prefixMatches]);
  const store = new ObjectVersionStore(container, name, { listObjectVersions });

  await store.loadMore();
  expect(store.hasMore).toBe(true);
  expect(listObjectVersions).toHaveBeenNthCalledWith(1, container, name, {
    limit: VERSION_PAGE_SIZE,
  });

  await store.loadMore();
  expect(listObjectVersions).toHaveBeenNthCalledWith(2, container, name, {
    limit: VERSION_PAGE_SIZE,
    marker: name,
    version_marker: 'null',
  });
  expect(store.rows).toHaveLength(VERSION_PAGE_SIZE + 1);
  expect(store.rows.every((row) => row.name === name)).toBe(true);
  expect(store.rows).toContainEqual(exactMatch);
  expect(store.hasMore).toBe(false);
  await store.loadMore();
  expect(listObjectVersions).toHaveBeenCalledTimes(2);
});

it('uses both paging markers for the container-wide version listing', async () => {
  const store = new ContainerStore();
  const firstPage = Array.from(
    { length: CONTAINER_VERSION_DELETE_LIMIT },
    (_, index) => ({ name, version_id: String(2000 - index) })
  );
  const finalRow = { name: `${name}.backup`, version_id: '999' };
  const { listObjectVersions } = store.client;
  listObjectVersions
    .mockResolvedValueOnce(firstPage)
    .mockResolvedValueOnce([finalRow]);

  await expect(store.loadVersionsForDeletion(container)).resolves.toEqual([
    ...firstPage,
    finalRow,
  ]);
  expect(listObjectVersions).toHaveBeenNthCalledWith(1, container, '', {
    limit: CONTAINER_VERSION_DELETE_LIMIT,
  });
  expect(listObjectVersions).toHaveBeenNthCalledWith(2, container, '', {
    limit: 1,
    marker: name,
    version_marker: firstPage[firstPage.length - 1].version_id,
  });
  expect(listObjectVersions).toHaveBeenCalledTimes(2);
});
