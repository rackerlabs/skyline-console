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

import React from 'react';
import { Alert } from 'antd';
import { ConfirmAction } from 'containers/Action';
import globalObjectStore, { ObjectStore } from 'stores/swift/object';
import { allCanChangePolicy } from 'resources/skyline/policy';
import { isFile, getSwiftStorageWarnings } from 'resources/swift/container';
import {
  VERSIONING_SUSPENDED,
  isVersionedState,
} from 'resources/swift/versioning';
import warningStyles from 'components/SwiftStorageWarning/index.less';

export default class Delete extends ConfirmAction {
  get id() {
    return 'delete';
  }

  get isFile() {
    if (!this.item) {
      return true;
    }
    return isFile(this.item);
  }

  get title() {
    return this.isFile ? t('Delete File') : t('Delete Folder');
  }

  get name() {
    return this.title;
  }

  get isDanger() {
    return true;
  }

  get buttonText() {
    return t('Delete');
  }

  get actionName() {
    return this.title;
  }

  getItemName = (item) => item.shortName;

  policy = allCanChangePolicy;

  getVersioningNote = (items) => {
    const { name, versioning } = globalObjectStore.container || {};
    const allFilesInContainer = items.every(
      (item) => isFile(item) && item.container === name
    );
    if (!allFilesInContainer || !isVersionedState(versioning?.state)) {
      return null;
    }
    if (versioning.state === VERSIONING_SUSPENDED) {
      return (
        <Alert
          type="warning"
          showIcon
          message={t(
            'This container is suspended. No delete marker is written, and content not already in history is removed permanently.'
          )}
        />
      );
    }
    return <p>{t('This object can be restored from Show deleted.')}</p>;
  };

  confirmContext = (data) => {
    const message = t('Are you sure to {action} (instance: {name})?', {
      action: this.actionNameDisplay || this.title,
      name: this.getName(data),
    });
    const items = Array.isArray(data) ? data : [data];
    const warnings = [
      ...new Set(
        items.flatMap((item) => getSwiftStorageWarnings(item.container, item))
      ),
    ];
    const versioningNote = this.getVersioningNote(items);
    if (!warnings.length && !versioningNote) {
      return message;
    }
    return (
      <div>
        <p>{this.unescape(message)}</p>
        {versioningNote}
        {warnings.map((warning) => (
          <Alert
            key={warning}
            className={warningStyles['delete-warning']}
            type="warning"
            showIcon
            message={warning}
          />
        ))}
      </div>
    );
  };

  onSubmit = async (data) => {
    if (isFile(data)) {
      this.showConfirmErrorBeforeSubmit = false;
      return globalObjectStore.delete(data);
    }
    const store = new ObjectStore();
    const { container, name } = data;
    const records = await store.fetchList({ container, path: name });
    if (records.length > 0) {
      this.showConfirmErrorBeforeSubmit = true;
      const folderName = this.item.shortName || this.item.name || name;
      this.confirmErrorMessageBeforeSubmit = t(
        'Cannot delete folder "{name}". The folder is not empty.',
        {
          name: folderName,
        }
      );
      return Promise.reject();
    }
    this.showConfirmErrorBeforeSubmit = false;
    return globalObjectStore.delete(data);
  };
}
