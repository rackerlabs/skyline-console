import React, { useEffect, useMemo, useState } from 'react';
import { observer } from 'mobx-react';
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Dropdown,
  Menu,
  Skeleton,
  Table,
  Tag,
  Typography,
} from 'antd';
import FileSaver from 'file-saver';
import { DownOutlined, HistoryOutlined } from '@ant-design/icons';
import Confirm from 'components/Confirm';
import Notify from 'components/Notify';
import ObjectVersionStore, { DELETE_ONLY } from 'stores/swift/object-version';
import {
  canRestoreVersion,
  getObjectShortName,
  getPreviousRecoverableVersion,
  getVersionId,
  getVersionKey,
  isCurrentVersion,
  isDeleteMarker,
  isNotFoundError,
} from 'resources/swift/object-version';
import { getSwiftErrorBody } from 'resources/swift/versioning';
import { bytesFilter } from 'utils';
import { getLocalTimeStr } from 'utils/time';
import {
  DeleteAllModal,
  confirmDeleteCurrentVersion,
  confirmDeleteVersion,
  markerDeleteContent,
  objectDeletedToast,
  versionDeleteContent,
} from './VersionsDelete';
import styles from './Versions.less';

const versionDate = (row) =>
  row.last_modified ? getLocalTimeStr(row.last_modified) : '-';

export function VersionDetails({ store, row }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setError('');
    store.fetchMetadata(row).then(
      (result) => active && setData(result),
      (reason) => active && setError(getSwiftErrorBody(reason))
    );
    return () => {
      active = false;
    };
  }, [store, getVersionKey(row), attempt]);

  if (error) {
    return (
      <>
        <Alert
          type="error"
          showIcon
          message={t('Unable to load version details.')}
          description={error}
        />
        <Button onClick={() => setAttempt(attempt + 1)}>{t('Retry')}</Button>
      </>
    );
  }
  if (!data) {
    return <Skeleton active paragraph={{ rows: 3 }} />;
  }
  return (
    <Descriptions
      className={styles['version-details']}
      size="small"
      column={1}
      bordered
    >
      <Descriptions.Item label={t('Content Type')}>
        {data.contentType || '-'}
      </Descriptions.Item>
      <Descriptions.Item label="ETag">{data.etag || '-'}</Descriptions.Item>
      <Descriptions.Item label={t('Size')}>
        {data.size === undefined || data.size === null || data.size === ''
          ? '-'
          : `${data.size} ${t('bytes')}`}
      </Descriptions.Item>
      {data.metadata.map(([key, value]) => (
        <Descriptions.Item key={key} label={key}>
          {value}
        </Descriptions.Item>
      ))}
    </Descriptions>
  );
}

function VersionRowActions({
  item,
  row,
  store,
  versions,
  onVersionGone,
  onChanged,
}) {
  const [largeObject, setLargeObject] = useState(null);
  const versionKey = getVersionKey(row);
  const offerRestore = canRestoreVersion(row);
  const isMarker = isDeleteMarker(row);
  const isCurrent = isCurrentVersion(row, versions);
  const confirmName = getObjectShortName(item);

  useEffect(() => {
    setLargeObject(null);
  }, [versionKey]);

  const handleGoneOrError = (error) => {
    if ((error && error.isVersionGone) || isNotFoundError(error)) {
      onVersionGone();
      return true;
    }
    Notify.error(getSwiftErrorBody(error));
    return false;
  };

  const runAction = async (
    request,
    successMessage,
    { refreshList = true } = {}
  ) => {
    try {
      const result = await request();
      Notify.success(
        typeof successMessage === 'function'
          ? successMessage(result)
          : successMessage
      );
      await onChanged(refreshList);
    } catch (error) {
      if (!handleGoneOrError(error)) {
        throw error;
      }
    }
  };

  const confirmAction = (title, content, onOk) => {
    Confirm.confirm({
      title,
      content,
      okText: t('Confirm'),
      cancelText: t('Cancel'),
      onOk,
    });
  };

  const download = async () => {
    try {
      const response = await store.download(row);
      FileSaver.saveAs(response.data || response, confirmName);
    } catch (error) {
      handleGoneOrError(error);
    }
  };

  const deleteRow = (content) =>
    confirmDeleteVersion(content, () =>
      runAction(() => store.deleteVersion(row), t('Version deleted.'), {
        refreshList: isCurrent,
      })
    );

  const deleteCurrent = async (mode) => {
    try {
      const { promoteFailed, missingPrevious } =
        await store.deleteCurrentVersion(row, mode);
      if (promoteFailed) {
        Notify.warn(objectDeletedToast());
      } else if (missingPrevious || mode === DELETE_ONLY) {
        Notify.success(objectDeletedToast());
      } else {
        Notify.success(t('Version deleted.'));
      }
      await onChanged();
    } catch (error) {
      if (!handleGoneOrError(error)) {
        throw error;
      }
    }
  };

  const onMenuVisibleChange = async (visible) => {
    if (!visible || !offerRestore || largeObject !== null) {
      return;
    }
    try {
      setLargeObject(await store.isLargeObject(row));
    } catch (error) {
      handleGoneOrError(error);
    }
  };

  const showRestoreAsNew = offerRestore && largeObject === false;

  if (isMarker) {
    return (
      <Button
        type="link"
        size="small"
        danger
        onClick={() => deleteRow(markerDeleteContent(confirmName))}
      >
        {t('Delete version')}
      </Button>
    );
  }

  return (
    <>
      <Dropdown
        trigger={['click']}
        onVisibleChange={onMenuVisibleChange}
        overlay={
          <Menu>
            <Menu.Item key="download" onClick={download}>
              {t('Download')}
            </Menu.Item>
            {offerRestore && (
              <Menu.Item
                key="restore"
                onClick={() =>
                  confirmAction(
                    t('Restore'),
                    t(
                      'Make the version from {date} current? Newer versions stay in history.',
                      { date: versionDate(row) }
                    ),
                    () =>
                      runAction(
                        () => store.restore(row),
                        t('Version restored.')
                      )
                  )
                }
              >
                {t('Restore')}
              </Menu.Item>
            )}
            {showRestoreAsNew && (
              <Menu.Item
                key="restore-as-new"
                onClick={() =>
                  confirmAction(
                    t('Restore as new version'),
                    t(
                      'Copy the version from {date} to create a new current version? This duplicates storage.',
                      { date: versionDate(row) }
                    ),
                    () =>
                      runAction(
                        () => store.restoreAsNewVersion(row),
                        (versionId) =>
                          versionId
                            ? t('Restored as new version {id}', {
                                id: versionId,
                              })
                            : t('Restored as new version.')
                      )
                  )
                }
              >
                {t('Restore as new version')}
              </Menu.Item>
            )}
            <Menu.Item
              key="delete"
              danger
              className={styles['delete-menu-item']}
              onClick={() => {
                if (isCurrent) {
                  confirmDeleteCurrentVersion({
                    confirmName,
                    previous: getPreviousRecoverableVersion(versions, row),
                    onConfirm: deleteCurrent,
                  });
                } else {
                  deleteRow(versionDeleteContent(confirmName));
                }
              }}
            >
              {t('Delete version')}
            </Menu.Item>
          </Menu>
        }
      >
        <Button type="link" size="small">
          {t('Actions')} <DownOutlined />
        </Button>
      </Dropdown>
    </>
  );
}

class VersionsDrawerContent extends React.Component {
  constructor(props) {
    super(props);
    this.state = { versionGone: false, deleteAllOpen: false };
  }

  refreshDrawer = async (versionGone = false, refreshList = true) => {
    this.setState({ versionGone });
    await this.props.store.reload();
    if (refreshList && this.props.onChanged) {
      await this.props.onChanged();
    }
  };

  closeDeleteAll = async (refresh = false) => {
    this.setState({ deleteAllOpen: false });
    if (!refresh) {
      return;
    }
    await this.refreshDrawer(false);
    if (!this.props.store.rows.length) {
      this.props.onClose();
    }
  };

  render() {
    const { item, onClose, store } = this.props;
    const { versionGone, deleteAllOpen } = this.state;
    const versionCount = store.hasMore
      ? t('{count} versions loaded so far', { count: store.rows.length })
      : t('Total versions: {count}', { count: store.rows.length });
    const versions = store.rows.slice();
    const confirmName = getObjectShortName(item);
    const columns = [
      {
        title: t('Status'),
        key: 'status',
        width: 170,
        render: (_, row) => (
          <div className={styles['version-status']}>
            {isCurrentVersion(row, versions) && (
              <Tag color="green">{t('Current')}</Tag>
            )}
            {isDeleteMarker(row) && <Tag color="red">{t('Deleted')}</Tag>}
            {getVersionId(row) === 'null' && <Tag>{t('Pre-versioning')}</Tag>}
          </div>
        ),
      },
      {
        title: t('Last Updated'),
        dataIndex: 'last_modified',
        width: 180,
        className: styles['version-date'],
        render: (value) => (value ? getLocalTimeStr(value) : '-'),
      },
      {
        title: t('Size'),
        dataIndex: 'bytes',
        width: 90,
        render: (value, row) =>
          isDeleteMarker(row) ? '-' : bytesFilter(value),
      },
      {
        title: t('Version ID'),
        key: 'version_id',
        width: 230,
        render: (_, row) => (
          <Typography.Text
            copyable={{ text: getVersionId(row) }}
            className={styles['version-id']}
          >
            {getVersionId(row)}
          </Typography.Text>
        ),
      },
      {
        title: t('Actions'),
        key: 'actions',
        width: 140,
        render: (_, row) => (
          <VersionRowActions
            item={item}
            row={row}
            store={store}
            versions={versions}
            onVersionGone={() => this.refreshDrawer(true)}
            onChanged={(refreshList) => this.refreshDrawer(false, refreshList)}
          />
        ),
      },
    ];

    return (
      <Drawer
        visible
        className={styles['versions-drawer']}
        style={{
          top: globalCSS.headerHeight,
          height: `calc(100% - ${globalCSS.headerHeight})`,
        }}
        title={
          <div className={styles['drawer-title']}>
            <HistoryOutlined className={styles['drawer-icon']} />
            <div className={styles['drawer-title-text']}>
              <div>{t('Versions')}</div>
              <div className={styles['drawer-file-name']}>
                {item.shortName || item.name}
              </div>
            </div>
          </div>
        }
        width="min(960px, 100%)"
        onClose={onClose}
        footer={
          <div className={styles['drawer-footer']}>
            {store.hasMore && (
              <Button loading={store.loading} onClick={store.loadMore}>
                {store.error ? t('Retry') : t('Load More')}
              </Button>
            )}
            <Button
              danger
              disabled={!versions.length || store.loading}
              onClick={() => this.setState({ deleteAllOpen: true })}
            >
              {t('Delete all versions')}
            </Button>
          </div>
        }
      >
        <div className={styles['versions-summary']}>
          <div className={styles['object-path']}>
            {item.container}/{item.name}
          </div>
          <Typography.Text type="secondary">{versionCount}</Typography.Text>
        </div>
        {versionGone && (
          <Alert
            className={styles['versions-error']}
            type="warning"
            showIcon
            message={t('This version no longer exists')}
          />
        )}
        {store.error && (
          <Alert
            className={styles['versions-error']}
            type="error"
            showIcon
            message={t('Unable to load versions.')}
            description={store.error}
          />
        )}
        <Table
          className={styles['versions-table']}
          size="small"
          rowKey={getVersionKey}
          rowClassName={(row) =>
            isCurrentVersion(row, versions) ? styles['version-current'] : ''
          }
          columns={columns}
          dataSource={versions}
          loading={store.loading}
          pagination={false}
          scroll={{ x: 820 }}
          expandable={{
            rowExpandable: (row) => !isDeleteMarker(row),
            expandedRowRender: (row) => (
              <VersionDetails store={store} row={row} />
            ),
          }}
        />
        <DeleteAllModal
          visible={deleteAllOpen}
          confirmName={confirmName}
          store={store}
          onCancel={this.closeDeleteAll}
          onDone={() => this.closeDeleteAll(true)}
        />
      </Drawer>
    );
  }
}

export const VersionsDrawer = observer(VersionsDrawerContent);

const VersionsButton = observer(({ store, onClick }) => (
  <button
    type="button"
    className={`link-class ${styles['versions-link']}`}
    title={store.error ? t('Unable to load versions.') : undefined}
    onClick={onClick}
  >
    <HistoryOutlined className={styles['versions-link-icon']} />
    {t('Versions')}
  </button>
));

export default function Versions({ item, onChanged }) {
  const [visible, setVisible] = useState(false);
  const store = useMemo(
    () => new ObjectVersionStore(item.container, item.name),
    [item]
  );

  useEffect(() => {
    if (visible && store.rows.length === 0 && store.hasMore && !store.loading) {
      store.loadMore();
    }
  }, [visible, store]);

  return (
    <>
      <VersionsButton store={store} onClick={() => setVisible(true)} />
      {visible && (
        <VersionsDrawer
          key={`${item.container}/${item.name}`}
          item={item}
          store={store}
          onClose={() => setVisible(false)}
          onChanged={onChanged}
        />
      )}
    </>
  );
}
