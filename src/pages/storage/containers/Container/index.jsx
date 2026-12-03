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

import React, { useEffect, useState } from 'react';
import { observer, inject } from 'mobx-react';
import { Popover, Col, Row, Skeleton, Tag } from 'antd';
import Base from 'containers/List';
import SwiftStorageWarning from 'components/SwiftStorageWarning';
import globalContainerStore, { ContainerStore } from 'stores/swift/container';
import globalSwiftInfoStore from 'stores/swift/info';
import { bytesFilter } from 'utils/index';
import { allCanChangePolicy } from 'resources/skyline/policy';
import {
  getVersioningLabel,
  isVersionedState,
  VERSIONING_UNKNOWN,
} from 'resources/swift/versioning';
import { getStrFromTimestamp } from 'utils/time';
import { swiftEndpoint } from 'client/client/constants';
import featureStore from 'stores/skyline/features';
import actionConfigs from './actions';
import CDNUrl from './CDNUrl';
import DeleteVersionedContainer from './DeleteVersionedContainer';
import VersioningStatus from './VersioningStatus';

function renderUrl(url) {
  return <CDNUrl url={url} maxWidth={220} />;
}

function PopUpContent({ name }) {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let timeout = null;
    (async function () {
      setLoading(true);
      const cb = await new ContainerStore().fetchDetail({ name });
      if (globalSwiftInfoStore.isVersioningSupported && cb && cb.versioning) {
        globalContainerStore.setVersioning(name, cb.versioning);
      }
      timeout = setTimeout(() => {
        setLoading(false);
        setData(cb);
      }, 200);
    })();
    return () => {
      clearTimeout(timeout);
    };
  }, []);
  const showVersioning = globalSwiftInfoStore.isVersioningSupported;
  const versioningState = (data.versioning || {}).state;
  const isVersioned = showVersioning && isVersionedState(versioningState);
  const content = loading ? (
    <Skeleton loading={loading} />
  ) : (
    <>
      {showVersioning && (
        <Row>
          <Col span={8}>{t('Versioning')}</Col>
          <Col span={12}>
            {!versioningState || versioningState === VERSIONING_UNKNOWN
              ? '-'
              : getVersioningLabel(versioningState)}
          </Col>
        </Row>
      )}
      <Row>
        <Col span={8}>
          {isVersioned ? t('Current objects') : t('Object Count')}
        </Col>
        <Col span={12}>{data.object_count}</Col>
      </Row>
      <Row>
        <Col span={8}>{t('Size')}</Col>
        <Col span={12}>
          {bytesFilter(data.used)}
          {isVersioned && (
            <div style={{ color: 'rgba(0, 0, 0, 0.45)', fontSize: 12 }}>
              {t('includes stored versions')}
            </div>
          )}
        </Col>
      </Row>
      <Row>
        <Col span={8}>{t('Created At')}</Col>
        <Col span={12}>{getStrFromTimestamp(data.timestamp)}</Col>
      </Row>
      <Row>
        <Col span={8}>{t('Storage Policy')}</Col>
        <Col span={12}>{data.storage_policy}</Col>
      </Row>
      <Row>
        <Col span={8}>{t('Public Access')}</Col>
        <Col span={12}>
          {data.link ? (
            <a
              type="link"
              href={data.link.endsWith('/') ? data.link : `${data.link}/`}
              target="_blank"
              rel="noreferrer"
            >
              {t('Click To View')}
            </a>
          ) : (
            t('Private')
          )}
        </Col>
      </Row>
      {featureStore.isEnabled('storage_swift_cdn') && (
        <>
          <Row>
            <Col span={8}>{t('CDN')}</Col>
            <Col span={12}>
              {data.cdn_enabled ? t('Enabled') : t('Disabled')}
            </Col>
          </Row>
          {!!data.cdn_enabled && (
            <>
              <Row>
                <Col span={8}>{t('Public HTTP URL')}</Col>
                <Col span={12}>{renderUrl(data.public_http_url)}</Col>
              </Row>
              <Row>
                <Col span={8}>{t('Public HTTPS URL')}</Col>
                <Col span={12}>{renderUrl(data.public_https_url)}</Col>
              </Row>
            </>
          )}
        </>
      )}
    </>
  );
  return (
    <div key={`container_${name}`} style={{ width: 300 }}>
      {content}
    </div>
  );
}

export class Container extends Base {
  init() {
    this.store = globalContainerStore;
    if (swiftEndpoint()) {
      globalSwiftInfoStore.fetchInfo();
    }
  }

  fetchData = async (newParams) => {
    await globalSwiftInfoStore.fetchInfo();
    await this.store.fetchList(newParams);
    this.list.silent = false;
  };

  get isVersioningSupported() {
    return globalSwiftInfoStore.isVersioningSupported;
  }

  get policy() {
    return allCanChangePolicy;
  }

  get checkEndpoint() {
    return true;
  }

  get endpoint() {
    return swiftEndpoint();
  }

  get name() {
    return t('containers');
  }

  get actionConfigs() {
    return actionConfigs;
  }

  showVersionedDelete = (request) => {
    this.setState(({ versionedDeletes = [] }) => ({
      versionedDeletes: [...versionedDeletes, request],
    }));
  };

  finishVersionedDelete = (request, success) => {
    this.setState(({ versionedDeletes }) => ({
      versionedDeletes: versionedDeletes.filter((item) => item !== request),
    }));
    if (success) {
      request.onSuccess();
    } else {
      request.onClose();
    }
  };

  getBaseTableProps() {
    const props = super.getBaseTableProps();
    return {
      ...props,
      containerProps: {
        ...props.containerProps,
        showVersionedDelete: this.showVersionedDelete,
      },
    };
  }

  renderHeader() {
    const { versionedDeletes = [] } = this.state;
    const [request] = versionedDeletes;
    return request ? (
      <DeleteVersionedContainer
        key={request.name}
        name={request.name}
        store={this.store}
        onClose={() => this.finishVersionedDelete(request, false)}
        onDeleted={() => this.finishVersionedDelete(request, true)}
      />
    ) : null;
  }

  get hideCustom() {
    return !this.isVersioningSupported;
  }

  get hideDownload() {
    return true;
  }

  get rowKey() {
    return 'name';
  }

  getColumns = () => {
    const columns = [
      {
        title: t('Name'),
        dataIndex: 'name',
        render: (name, record) => (
          <span style={{ display: 'flex', alignItems: 'center' }}>
            <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              {this.getLinkRender('containerDetail', name || record.id, {
                id: record.id,
              })}
            </span>
            <SwiftStorageWarning
              container={name || record.id}
              isFreezerContainer={record.isFreezerContainer}
            />
          </span>
        ),
      },
      {
        title: t('Size'),
        dataIndex: 'bytes',
        valueRender: 'bytes',
      },
      {
        title: t('Last Updated'),
        dataIndex: 'last_modified',
        isHideable: true,
        valueRender: 'sinceTime',
      },
      {
        title: t('CDN'),
        dataIndex: 'cdn_enabled',
        isHideable: true,
        render: (value) =>
          value ? (
            <Tag color="green">{t('Enabled')}</Tag>
          ) : (
            <Tag>{t('Disabled')}</Tag>
          ),
      },
      {
        title: t('Versioning'),
        dataIndex: 'versioning',
        isHideable: true,
        render: (_, record) => (
          <VersioningStatus name={record.name || record.id} />
        ),
      },
      {
        title: t('Detail Info'),
        dataIndex: 'detail',
        isHideable: true,
        render: (_, data) => {
          const content = <PopUpContent name={data.name} />;
          return (
            <Popover content={content} destroyTooltipOnHide trigger="click">
              <span className="link-class">{t('Detail Info')}</span>
            </Popover>
          );
        },
      },
    ];
    return columns.filter((column) => {
      if (column.dataIndex === 'cdn_enabled') {
        return featureStore.isEnabled('storage_swift_cdn');
      }
      if (column.dataIndex === 'versioning') {
        return this.isVersioningSupported;
      }
      return true;
    });
  };

  get searchFilters() {
    return [
      {
        label: t('Name'),
        name: 'name',
      },
    ];
  }
}

export default inject('rootStore')(observer(Container));
