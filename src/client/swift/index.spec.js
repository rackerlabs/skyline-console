import Axios from 'axios';
import swiftClient from './index';

jest.mock('stores/root', () => ({
  __esModule: true,
  default: {
    user: { project: { id: 'project-1' } },
    endpoints: { swift: '/api/openstack/regionone/swift' },
  },
}));

const container = 'test container';
const name = 'a folder/café 雪 %?#.txt';
const versionId = '1700000000.00000+a/b &雪';
const containerPath =
  '/api/openstack/regionone/swift/v1/AUTH_project-1/test%20container';
const encodedName = 'a%20folder/caf%C3%A9%20%E9%9B%AA%20%25%3F%23.txt';
const originalAdapter = Axios.defaults.adapter;
let adapter;

beforeEach(() => {
  adapter = jest.fn(async (config) => ({
    config,
    status: 200,
    headers: {},
    data: [],
  }));
  Axios.defaults.adapter = adapter;
});

afterEach(() => {
  Axios.defaults.adapter = originalAdapter;
});

it.each([
  ['downloadObjectVersion', 'get'],
  ['showObjectVersionMetadata', 'head'],
  ['restoreObjectVersion', 'put'],
  ['copyObjectVersion', 'copy'],
  ['deleteObjectVersion', 'delete'],
])(
  'encodes the object name and version ID for %s',
  async (operation, method) => {
    await swiftClient.container[operation](container, name, versionId);

    expect(adapter).toHaveBeenCalledTimes(1);
    const [[config]] = adapter.mock.calls;
    const url = new URL(Axios.getUri(config), 'http://localhost');
    expect(config.method).toBe(method);
    expect(url.pathname).toBe(`${containerPath}/${encodedName}`);
    expect(url.searchParams.getAll('version-id')).toEqual([versionId]);
    expect(url.hash).toBe('');
    if (method === 'copy') {
      expect(config.headers.Destination).toBe(
        `test%20container/${encodedName}`
      );
    }
  }
);

it('serializes the versions flag and both paging markers', async () => {
  await swiftClient.container.listObjectVersions(container, name, {
    limit: 100,
    marker: name,
    version_marker: versionId,
  });

  expect(adapter).toHaveBeenCalledTimes(1);
  const [[config]] = adapter.mock.calls;
  const url = new URL(Axios.getUri(config), 'http://localhost');
  expect(config.method).toBe('get');
  expect(url.pathname).toBe(containerPath);
  expect(Object.fromEntries(url.searchParams)).toEqual({
    versions: '',
    format: 'json',
    prefix: name,
    limit: '100',
    marker: name,
    version_marker: versionId,
  });
});
