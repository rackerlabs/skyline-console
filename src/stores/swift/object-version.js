import { action, observable, runInAction } from 'mobx';
import swiftClient from 'client/swift';
import {
  canRestoreVersion,
  createVersionGoneError,
  DELETE_VERSION_CONCURRENCY,
  getObjectVersionIdHeader,
  getObjectVersionMetadata,
  getPreviousRecoverableVersion,
  getVersionId,
  isDeleteMarker,
  isLargeObjectHeaders,
  isNotFoundError,
  mergeObjectVersions,
  runWithConcurrency,
} from 'resources/swift/object-version';
import { getSwiftErrorBody } from 'resources/swift/versioning';

export const VERSION_PAGE_SIZE = 100;

export const MAKE_PREVIOUS_CURRENT = 'make_previous_current';
export const DELETE_ONLY = 'delete_only';

export default class ObjectVersionStore {
  @observable rows = [];

  @observable loading = false;

  @observable hasMore = true;

  @observable error = '';

  cursor = null;

  constructor(container, name, client = swiftClient.container) {
    this.container = container;
    this.name = name;
    this.client = client;
  }

  @action
  loadMore = async () => {
    if (this.loading || !this.hasMore) {
      return;
    }
    this.loading = true;
    this.error = '';
    try {
      const params = { limit: VERSION_PAGE_SIZE };
      if (this.cursor) {
        params.marker = this.cursor.name;
        params.version_marker = getVersionId(this.cursor);
      }
      const page = await this.client.listObjectVersions(
        this.container,
        this.name,
        params
      );
      runInAction(() => {
        this.rows = mergeObjectVersions(this.rows, page, this.name);
        this.hasMore =
          page.length >= VERSION_PAGE_SIZE &&
          page.every((row) => row.name === this.name);
        if (page.length) {
          this.cursor = page[page.length - 1];
        }
      });
    } catch (error) {
      runInAction(() => {
        this.error = isNotFoundError(error)
          ? t('The container or object no longer exists.')
          : getSwiftErrorBody(error);
      });
    } finally {
      runInAction(() => {
        this.loading = false;
      });
    }
  };

  @action
  reload = async () => {
    runInAction(() => {
      this.rows = [];
      this.cursor = null;
      this.hasMore = true;
      this.error = '';
      this.loading = false;
    });
    await this.loadMore();
  };

  headVersion = async (row) => {
    const { headers } = await this.client.showObjectVersionMetadata(
      this.container,
      this.name,
      getVersionId(row)
    );
    return headers || {};
  };

  fetchMetadata = async (row) =>
    getObjectVersionMetadata(await this.headVersion(row), row.bytes);

  isLargeObject = async (row) =>
    isLargeObjectHeaders(await this.headVersion(row));

  download = (row) => {
    if (isDeleteMarker(row)) {
      return Promise.reject(
        new Error(t('Deleted versions cannot be downloaded.'))
      );
    }
    return this.client.downloadObjectVersion(
      this.container,
      this.name,
      getVersionId(row)
    );
  };

  runRestoreCall = async (row, request) => {
    if (!canRestoreVersion(row)) {
      throw new Error(t('This version cannot be restored.'));
    }
    try {
      return await request();
    } catch (error) {
      if (isNotFoundError(error)) {
        throw createVersionGoneError();
      }
      throw error;
    }
  };

  restore = (row) =>
    this.runRestoreCall(row, () =>
      this.client.restoreObjectVersion(
        this.container,
        this.name,
        getVersionId(row)
      )
    );

  restoreAsNewVersion = (row) =>
    this.runRestoreCall(row, async () => {
      const response = await this.client.copyObjectVersion(
        this.container,
        this.name,
        getVersionId(row)
      );
      return getObjectVersionIdHeader((response && response.headers) || {});
    });

  deleteVersion = async (row) => {
    try {
      await this.client.deleteObjectVersion(
        this.container,
        this.name,
        getVersionId(row)
      );
    } catch (error) {
      if (isNotFoundError(error)) {
        throw createVersionGoneError();
      }
      throw error;
    }
  };

  deleteCurrentVersion = async (row, mode = MAKE_PREVIOUS_CURRENT) => {
    const promote = mode === MAKE_PREVIOUS_CURRENT;
    const previous = promote
      ? getPreviousRecoverableVersion(this.rows.slice(), row)
      : null;
    await this.deleteVersion(row);
    if (!promote) {
      return {};
    }
    if (!previous) {
      return { missingPrevious: true };
    }
    try {
      await this.client.restoreObjectVersion(
        this.container,
        this.name,
        getVersionId(previous)
      );
      return {};
    } catch (error) {
      return { promoteFailed: true };
    }
  };

  loadAllVersions = async () => {
    const loadRest = async () => {
      if (!this.hasMore || this.error) {
        return;
      }
      await this.loadMore();
      await loadRest();
    };
    await this.reload();
    await loadRest();
    if (this.error) {
      throw new Error(this.error);
    }
    return this.rows.slice();
  };

  deleteAllVersions = ({ rows, onProgress }) =>
    runWithConcurrency(
      rows,
      DELETE_VERSION_CONCURRENCY,
      (row) => this.deleteVersion(row),
      onProgress
    );
}
