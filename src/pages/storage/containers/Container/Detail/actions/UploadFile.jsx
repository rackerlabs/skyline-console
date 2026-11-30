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

import { inject, observer } from 'mobx-react';
import Confirm from 'components/Confirm';
import { ModalAction } from 'containers/Action';
import globalObjectStore, { ObjectStore } from 'stores/swift/object';
import globalContainerStore from 'stores/swift/container';
import globalSwiftInfoStore from 'stores/swift/info';
import { allCanChangePolicy } from 'resources/skyline/policy';
import { getObjectVersionIdHeader } from 'resources/swift/object-version';
import {
  VERSIONING_ENABLED,
  VERSIONING_NONE,
  VERSIONING_SUSPENDED,
  isVersionedState,
} from 'resources/swift/versioning';

export const getContainerVersioningState = async (name, refresh = false) => {
  if (!name) {
    return VERSIONING_NONE;
  }
  const supported = await globalSwiftInfoStore.fetchInfo();
  if (!supported) {
    return VERSIONING_NONE;
  }
  if (refresh) {
    globalContainerStore.clearVersioning(name);
  }
  const info = await globalContainerStore.fetchVersioning(name);
  return info ? info.state : VERSIONING_NONE;
};

export const confirmReplaceObject = (state) =>
  new Promise((resolve) => {
    const suspended = state === VERSIONING_SUSPENDED;
    Confirm.confirm({
      title: suspended ? t('Overwrite file') : t('Upload new version'),
      content: suspended
        ? t(
            'The current content will be overwritten in place and is recoverable only if it already appears in history.'
          )
        : t(
            'Replace current version? The current version will be kept in history'
          ),
      autoFocusButton: suspended ? 'cancel' : undefined,
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });

export const versionUploadText = (response) => {
  const versionId = getObjectVersionIdHeader(response && response.headers);
  return versionId
    ? t('Uploaded as new version {id}', { id: versionId })
    : null;
};

export class UploadFile extends ModalAction {
  static id = 'upload-file';

  static title = t('Upload File');

  static keepModalOnSubmitError = true;

  static policy = allCanChangePolicy;

  init() {
    this.store = new ObjectStore();
    this.maxSize = 5;
    this.state = {
      ...this.state,
      versioningEnabled: false,
    };
    this.loadVersioning();
  }

  get containerName() {
    return (globalObjectStore.container || {}).name;
  }

  async loadVersioning() {
    const versioningEnabled =
      (await getContainerVersioningState(this.containerName)) ===
      VERSIONING_ENABLED;
    if (versioningEnabled !== this.state.versioningEnabled) {
      this.setState({ versioningEnabled });
    }
  }

  static allowed = (_, containerProps) => {
    const { isAdminPage } = containerProps;
    return Promise.resolve(!isAdminPage);
  };

  get name() {
    return t('Upload File');
  }

  get instanceName() {
    return this.values.file.name;
  }

  get hasRequestCancelCallback() {
    return true;
  }

  get tips() {
    if (!this.state.versioningEnabled) {
      return '';
    }
    return t(
      'Versioning is enabled on this container. If an object with the same name exists, a new version will be created.'
    );
  }

  get formStyle() {
    return { paddingBottom: 0 };
  }

  get defaultValue() {
    const { name, folder, prefix } = globalObjectStore.container || {};
    const destFolder = prefix || folder || '';
    return {
      container: name,
      dest_folder: destFolder,
    };
  }

  sizeValidate = (rule, value) => {
    if (!value) {
      return Promise.reject(t('Please select a file'));
    }
    const { size } = value;
    if (size <= this.maxSize * 1024 * 1024 * 1024) {
      return Promise.resolve();
    }
    return Promise.reject(
      t(
        'Please upload files smaller than { size }GiB on the page. It is recommended to upload files over { size }GiB using API.',
        { size: this.maxSize }
      )
    );
  };

  get formItems() {
    const { folder, prefix } = globalObjectStore.container || {};
    const destFolder = prefix || folder || '';
    return [
      {
        name: 'container',
        label: t('Container Name'),
        type: 'label',
      },
      {
        name: 'dest_folder',
        label: t('Dest Folder'),
        type: 'label',
        hidden: !destFolder,
      },
      {
        name: 'file',
        label: t('Select File'),
        type: 'upload',
        required: true,
        validator: this.sizeValidate,
      },
    ];
  }

  get showNotice() {
    return !this.cancelled;
  }

  get successText() {
    return versionUploadText(this.response) || super.successText;
  }

  onSubmit = async (values) => {
    const { container, ...rest } = values;
    const { file, dest_folder: destFolder = '' } = rest;
    const config = this.getUploadRequestConf();
    this.cancelled = false;
    const state = await getContainerVersioningState(this.containerName, true);
    const versioned = isVersionedState(state);
    const replacing =
      versioned &&
      (await this.store.objectExists(container, `${destFolder}${file.name}`));
    if (replacing && !(await confirmReplaceObject(state))) {
      this.cancelled = true;
      throw new Error('cancelled');
    }
    return this.store.createFile(
      container,
      { ...rest, skipNameCheck: versioned },
      { ...config, returnResponse: replacing }
    );
  };
}

export default inject('rootStore')(observer(UploadFile));
