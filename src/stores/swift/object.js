// Copyright 2021 99cloud
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { action, observable } from 'mobx';
import client from 'client';
import { swiftEndpoint } from 'client/client/constants';
import globalRootStore from 'stores/root';
import { fetchFreezerContainers } from 'stores/freezer/swift-containers';
import { parseVersioningHeaders } from 'resources/swift/versioning';
import { collateDeletedObjects } from 'resources/swift/object-version';
import Base from '../base';

export class ObjectStore extends Base {
  @observable
  container = null;

  @observable
  data = [];

  @observable
  hasNext = false;

  @observable
  copiedFiles = [];

  @observable
  hasCopy = false;

  @observable
  isCopy = true;

  @observable
  cutSourceVersioningState = null;

  @observable
  showDeleted = false;

  get client() {
    return client.swift.container.object;
  }

  get containerClient() {
    return client.swift.container;
  }

  get listResponseKey() {
    return '';
  }

  get listFilterByProject() {
    return false;
  }

  @action
  setShowDeleted = (showDeleted) => {
    this.showDeleted = !!showDeleted;
  };

  async listFetchByClient(params, originParams) {
    const { folder, container, prefix } = originParams;
    const { path } = params;
    // Dependency flags are per-container, so look them up only when the
    // container changes; folder navigation reuses the previous result.
    const previous = this.container;
    const reuseFlags =
      !!previous &&
      previous.name === container &&
      'isFreezerContainer' in previous;
    const listPromise = this.showDeleted
      ? this.containerClient.listObjectVersions(container, prefix || '', {
          delimiter: '/',
        })
      : this.client.list(container, params);
    const [result, freezerContainers] = await Promise.all([
      listPromise,
      reuseFlags ? null : fetchFreezerContainers(),
    ]);
    this.container = {
      name: container,
      folder: folder ? decodeURIComponent(folder) : folder,
      path,
      prefix,
      hasCopy: this.copiedFiles.length > 0,
      isFreezerContainer: reuseFlags
        ? previous.isFreezerContainer
        : freezerContainers.has(container),
      ...(reuseFlags
        ? {
            versioning: previous.versioning,
            isPublic: previous.isPublic,
          }
        : {}),
    };
    if (this.showDeleted) {
      return collateDeletedObjects(result || [], prefix || '');
    }
    return result;
  }

  get paramsFunc() {
    return (params) => {
      const {
        current,
        container,
        folder,
        search = '',
        prefix,
        ...rest
      } = params;
      const folderPath = folder || '';
      const searchPath = search || '';
      const realPath =
        prefix ||
        (folderPath || searchPath ? `${folderPath}${searchPath}` : '');
      const newParams = {
        format: 'json',
        delimiter: '/',
        ...rest,
      };

      if (realPath) {
        newParams.prefix = realPath;
      }
      return newParams;
    };
  }

  normalizeFolderPrefix = (folder) => {
    if (!folder || typeof folder !== 'string') {
      return '';
    }
    return folder.endsWith('/') ? folder : `${folder}/`;
  };

  getShortName = (item, folder) => {
    const { name, subdir } = item;
    const lName = subdir || name;
    const folderPath =
      typeof folder === 'string' && folder ? decodeURIComponent(folder) : '';
    return lName.substring(folderPath.length) || lName;
  };

  isFolder = (item) => item.subdir || item.name.slice(-1) === '/';

  getItemType = (it) => {
    return this.isFolder(it) ? 'folder' : 'file';
  };

  async listDidFetch(items) {
    const { name: containerName } = this.container || {};
    let isPublic = false;
    let versioning = null;

    if (containerName) {
      try {
        const { headers = {} } = await this.containerClient.showMetadata(
          containerName
        );
        isPublic = !!headers['x-container-read'];
        versioning = parseVersioningHeaders(headers);
      } catch (e) {
        isPublic = false;
      }
    }

    if (containerName && this.container?.name === containerName) {
      this.container = { ...this.container, versioning };
    }

    return this.updateData(items, isPublic);
  }

  async detailFetchByClient(resourceParams) {
    const { container, name } = resourceParams;
    const result = await this.containerClient.showObjectMetadata(
      container,
      name
    );
    const { headers = {} } = result;
    const data = {
      timestamp: headers['x-timestamp'],
      contentType: headers['content-type'],
      etag: headers.etag,
      size: headers['content-length'],
      originFileName: headers['x-object-meta-orig-filename'],
      versionId:
        headers['x-object-version-id'] &&
        headers['x-object-version-id'] !== 'null'
          ? headers['x-object-version-id']
          : null,
    };
    return data;
  }

  getPublicUrl = (container, objectPath) => {
    let swiftPublicEndpoint = swiftEndpoint();
    if (!swiftPublicEndpoint) {
      return null;
    }

    if (swiftPublicEndpoint.startsWith('/')) {
      swiftPublicEndpoint = `${window.location.origin}${swiftPublicEndpoint}`;
    }

    const projectId =
      this.containerClient?.project ||
      globalRootStore?.user?.project?.id ||
      globalRootStore?.projectId;
    if (!projectId) {
      return null;
    }

    const cleanEndpoint = swiftPublicEndpoint.replace(/\/$/, '');
    const baseUrl = cleanEndpoint.includes('/v1')
      ? cleanEndpoint
      : `${cleanEndpoint}/v1`;

    const encodedPath = objectPath
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/');

    return `${baseUrl}/AUTH_${projectId}/${container}/${encodedPath}`;
  };

  @action
  updateData = (items, isPublic = false) => {
    const { name, path, folder, prefix, hasCopy, isFreezerContainer } =
      this.container || {};
    return items
      .filter((it) => {
        if (!prefix) return true;
        const { name: itemName, subdir } = it;
        const fullItemName = subdir || itemName;
        return fullItemName !== prefix && itemName !== prefix;
      })
      .map((it) => {
        const itemType = this.getItemType(it);
        const itemName = it.subdir || it.name;
        const publicUrl =
          isPublic && itemType === 'file' && name
            ? this.getPublicUrl(name, itemName)
            : null;

        return {
          ...it,
          container: name,
          isFreezerContainer,
          path,
          folder,
          type: itemType,
          hasCopy,
          shortName: this.getShortName(it, prefix),
          name: itemName,
          isPublic,
          publicUrl,
        };
      });
  };

  @action
  async createFolder(container, data) {
    const { folder_name, dest_folder = '' } = data;
    const name = `${dest_folder}${folder_name}/`;
    await this.checkName(container, name);
    return this.submitting(this.containerClient.createFolder(container, name));
  }

  @action
  async createFile(container, data, config = {}) {
    const { file, dest_folder = '', skipNameCheck = false } = data;
    const name = `${dest_folder}${file.name}`;
    if (!skipNameCheck) {
      await this.checkName(container, name);
    }

    const headers = {
      'X-Object-Meta-Orig-Filename': encodeURIComponent(file.name),
      'Content-Length': file.size,
      'Content-Type': file.type,
      ...config.headers,
    };
    return this.submitting(
      this.containerClient.uploadFile(container, name, file, {
        headers,
        ...config,
      })
    );
  }

  @action
  async updateFile(container, file, name, config = {}) {
    const headers = {
      'X-Object-Meta-Orig-Filename': encodeURIComponent(file.name),
      'Content-Length': file.size,
      'Content-Type': file.type,
    };
    return this.submitting(
      this.containerClient.uploadFile(container, name, file, {
        headers,
        ...config,
      })
    );
  }

  @action
  async rename(container, name, newname) {
    this.isSubmitting = true;
    await this.checkName(container, newname);
    await this.containerClient.copy(container, name, container, newname);
    // An ordinary DELETE lets Swift retain the history under the old name.
    return this.delete({ container, name });
  }

  @action
  async downloadFile({ container, name }) {
    return this.client.show(container, name, null, {
      responseType: 'blob',
    });
  }

  @action
  delete = async ({ container, name }) => {
    return this.submitting(this.containerClient.deleteObject(container, name));
  };

  @action
  undelete = async (item) => {
    const { container, name, restoreVersionId, canRestore } = item || {};
    if (!canRestore || !restoreVersionId) {
      return Promise.reject(new Error(t('No recoverable data')));
    }
    return this.submitting(
      this.containerClient.restoreObjectVersion(
        container,
        name,
        restoreVersionId
      )
    );
  };

  @action
  objectExists = async (container, name) => {
    try {
      await this.containerClient.showObjectMetadata(container, name);
      return true;
    } catch (e) {
      return false;
    }
  };

  @action
  checkName = async (container, name) => {
    if (await this.objectExists(container, name)) {
      const err = {
        response: {
          data: t('An object with the same name already exists'),
        },
      };
      return Promise.reject(err);
    }
    return true;
  };

  @action
  copyFiles = async (files) => {
    this.copiedFiles = files;
    this.hasCopy = files.length > 0;
    this.isCopy = true;
    this.cutSourceVersioningState = null;
    return Promise.resolve();
  };

  @action
  cutFiles = async (files) => {
    const { name, versioning } = this.container || {};
    this.copiedFiles = files;
    this.hasCopy = files.length > 0;
    this.isCopy = false;
    this.cutSourceVersioningState =
      name === files[0]?.container ? versioning?.state ?? null : null;
    return Promise.resolve();
  };

  @action
  pasteFiles = async (folder) => {
    if (this.copiedFiles.length === 0) {
      return Promise.reject();
    }
    let realFolder = folder;
    if (!folder) {
      const { name, folder: currentFolder, prefix } = this.container || {};
      realFolder = {
        container: name,
        name: prefix || currentFolder || '',
      };
    }
    if (this.isCopy) {
      return this.pasteObjects(realFolder);
    }
    return this.moveObjects(realFolder);
  };

  @action
  async pasteObjects(folder) {
    const { container: toContainer, name } = folder;
    const destPrefix = this.normalizeFolderPrefix(name);
    const { container: fromContainer } = this.copiedFiles[0];
    await Promise.all(
      this.copiedFiles.map((it) => {
        const { shortName, name: fromName } = it;
        const toName = `${destPrefix}${shortName}`;
        return this.containerClient.copy(
          fromContainer,
          fromName,
          toContainer,
          toName
        );
      })
    );
  }

  @action
  async moveObjects(folder) {
    const filesToDelete = [...this.copiedFiles];
    const { container: originContainer } = filesToDelete[0];
    await this.pasteObjects(folder);
    await Promise.all(
      filesToDelete.map((it) => {
        const { name: fileName } = it;
        return this.containerClient.deleteObject(originContainer, fileName);
      })
    );
    this.copiedFiles = [];
    this.hasCopy = false;
    this.cutSourceVersioningState = null;
  }

  @action
  clearData(listUnmount) {
    this.list.reset();
    if (!listUnmount) {
      this.copiedFiles = [];
      this.hasCopy = false;
      this.cutSourceVersioningState = null;
      this.container = null;
    }
  }
}

const globalObjectStore = new ObjectStore();
export default globalObjectStore;
