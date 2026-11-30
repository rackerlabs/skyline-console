import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Input, Modal, Progress, Radio, Skeleton } from 'antd';
import Confirm from 'components/Confirm';
import confirmStyles from 'components/Confirm/index.less';
import Notify from 'components/Notify';
import {
  getVersionId,
  getVersionKey,
  isDeleteMarker,
} from 'resources/swift/object-version';
import { getSwiftErrorBody } from 'resources/swift/versioning';
import {
  DELETE_ONLY,
  MAKE_PREVIOUS_CURRENT,
} from 'stores/swift/object-version';
import { QuestionCircleFilled } from '@ant-design/icons';
import { bytesFilter } from 'utils';
import styles from './Versions.less';

const getVersionsBytes = (rows = []) =>
  rows.reduce((total, row) => {
    if (isDeleteMarker(row)) {
      return total;
    }
    const size = Number(row.bytes);
    return total + (Number.isFinite(size) ? size : 0);
  }, 0);

const MAX_DELETE_PASSES = 5;
const SETTLE_MS = 2000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const objectDeletedToast = () =>
  t(
    'Version deleted. The object now shows as deleted; restore it from Show deleted.'
  );

function DeleteCurrentContent({ confirmName, hasPrevious, onModeChange }) {
  const [mode, setMode] = useState(
    hasPrevious ? MAKE_PREVIOUS_CURRENT : DELETE_ONLY
  );

  const changeMode = (value) => {
    setMode(value);
    onModeChange(value);
  };

  return (
    <>
      <p>{t('Delete the current version of {name}?', { name: confirmName })}</p>
      <Radio.Group
        className={styles['delete-mode']}
        value={mode}
        onChange={(event) => changeMode(event.target.value)}
      >
        <Radio
          className={styles['delete-mode-option']}
          value={MAKE_PREVIOUS_CURRENT}
          disabled={!hasPrevious}
        >
          {t('Delete and make the previous version current')}
          <div className={styles['delete-mode-hint']}>
            {hasPrevious
              ? t('The newest remaining version becomes current.')
              : t('No previous recoverable version is available.')}
          </div>
        </Radio>
        <Radio className={styles['delete-mode-option']} value={DELETE_ONLY}>
          {t('Delete only (object will appear deleted)')}
          <div className={styles['delete-mode-hint']}>
            {t(
              'The object will leave the normal list and appear under Show deleted.'
            )}
          </div>
        </Radio>
      </Radio.Group>
    </>
  );
}

export function confirmDeleteCurrentVersion({
  confirmName,
  previous,
  onConfirm,
}) {
  let mode = previous ? MAKE_PREVIOUS_CURRENT : DELETE_ONLY;
  Confirm.confirm({
    title: t('Delete version'),
    content: (
      <DeleteCurrentContent
        confirmName={confirmName}
        hasPrevious={!!previous}
        onModeChange={(value) => {
          mode = value;
        }}
      />
    ),
    okText: t('Confirm'),
    cancelText: t('Cancel'),
    autoFocusButton: 'cancel',
    onOk: () => onConfirm(mode),
  });
}

export function DeleteAllModal({
  visible,
  confirmName,
  store,
  onCancel,
  onDone,
}) {
  const [typedName, setTypedName] = useState('');
  const [phase, setPhase] = useState('confirm');
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [failures, setFailures] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [summaryRows, setSummaryRows] = useState([]);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const [retryingKey, setRetryingKey] = useState('');

  useEffect(() => {
    if (!visible) {
      return undefined;
    }
    let active = true;
    setTypedName('');
    setPhase('confirm');
    setProgress({ done: 0, total: 0 });
    setFailures([]);
    setSubmitting(false);
    setRetryingKey('');
    setSummaryRows([]);
    setSummaryError('');
    setSummaryLoading(true);
    store
      .loadAllVersions()
      .then((rows) => {
        if (!active) {
          return;
        }
        setSummaryRows(rows);
      })
      .catch((error) => {
        if (!active) {
          return;
        }
        setSummaryError(
          getSwiftErrorBody(error) || t('Unable to load versions.')
        );
      })
      .finally(() => {
        if (active) {
          setSummaryLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [visible, store]);

  const nameMatches = typedName === confirmName;
  const versionCount = summaryRows.length;
  const versionBytes = useMemo(
    () => getVersionsBytes(summaryRows),
    [summaryRows]
  );

  const finish = async (failed) => {
    setFailures(failed);
    setPhase('done');
    if (!failed.length) {
      Notify.success(t('All versions deleted.'));
      await onDone();
    }
  };

  const runDeletes = async (rows, deletedKeys = new Set(), pass = 1) => {
    setPhase('running');
    setProgress({ done: 0, total: rows.length });
    const results = await store.deleteAllVersions({
      rows,
      onProgress: (done, total) => setProgress({ done, total }),
    });
    const failed = results
      .filter((result) => !result.ok)
      .map((result) => ({
        row: result.item,
        error: getSwiftErrorBody(result.error),
      }));
    if (failed.length) {
      return finish(failed);
    }
    rows.forEach((row) => deletedKeys.add(getVersionKey(row)));
    await sleep(SETTLE_MS);
    const pending = (await store.loadAllVersions()).filter(
      (row) => !deletedKeys.has(getVersionKey(row))
    );
    if (!pending.length) {
      return finish([]);
    }
    if (pass >= MAX_DELETE_PASSES) {
      return finish(
        pending.map((row) => ({
          row,
          error: t(
            'Could not confirm this version was removed. Run Delete all versions again.'
          ),
        }))
      );
    }
    return runDeletes(pending, deletedKeys, pass + 1);
  };

  const handleStart = async () => {
    setSubmitting(true);
    try {
      const rows = await store.loadAllVersions();
      if (!rows.length) {
        return finish([]);
      }
      await runDeletes(rows);
    } catch (error) {
      Notify.error(getSwiftErrorBody(error) || t('Unable to load versions.'));
      setPhase('confirm');
    } finally {
      setSubmitting(false);
    }
  };

  const finishRemaining = async () => {
    setPhase('running');
    await sleep(SETTLE_MS);
    const pending = await store.loadAllVersions();
    return pending.length ? runDeletes(pending) : finish([]);
  };

  const handleRetryOne = async (item) => {
    const key = getVersionKey(item.row);
    setRetryingKey(key);
    try {
      await store.deleteVersion(item.row);
    } catch (error) {
      if (!error.isVersionGone) {
        setFailures((prev) =>
          prev.map((failure) =>
            getVersionKey(failure.row) === key
              ? { ...failure, error: getSwiftErrorBody(error) }
              : failure
          )
        );
        setRetryingKey('');
        return;
      }
    }
    const remaining = failures.filter(
      (failure) => getVersionKey(failure.row) !== key
    );
    setFailures(remaining);
    setRetryingKey('');
    if (!remaining.length) {
      await finishRemaining();
    }
  };

  const handleClose = () => {
    onCancel(phase !== 'confirm');
  };

  const footerButtons =
    phase === 'confirm' ? (
      <>
        <Button onClick={handleClose}>{t('Cancel')}</Button>
        <Button
          type="primary"
          disabled={!nameMatches || summaryLoading || !!summaryError}
          loading={submitting || summaryLoading}
          onClick={handleStart}
        >
          {t('Delete all versions')}
        </Button>
      </>
    ) : phase === 'running' ? (
      <Button disabled>{t('Deleting…')}</Button>
    ) : (
      <>
        <Button onClick={handleClose}>
          {failures.length ? t('Close') : t('Done')}
        </Button>
      </>
    );

  return (
    <Modal
      visible={visible}
      onCancel={phase === 'running' ? undefined : handleClose}
      footer={null}
      closable={false}
      width={416}
      destroyOnClose
      maskClosable={phase !== 'running'}
      className={styles['delete-all-modal']}
    >
      <div className={styles['delete-all-body']}>
        <QuestionCircleFilled
          className={`${confirmStyles.warn} ${styles['delete-all-icon']}`}
        />
        <div className={styles['delete-all-content']}>
          <div className={styles['delete-all-title']}>
            {t('Delete all versions')}
          </div>
          <div className={styles['delete-all-text']}>
            {phase === 'confirm' && (
              <>
                <p>
                  {t(
                    'This permanently deletes every version of this object, including delete markers and pre-versioning rows.'
                  )}
                </p>
                {summaryLoading ? (
                  <Skeleton active paragraph={{ rows: 1 }} title={false} />
                ) : summaryError ? (
                  <Alert type="error" showIcon message={summaryError} />
                ) : (
                  <p>
                    {t('{count} versions, {size}', {
                      count: versionCount,
                      size: bytesFilter(versionBytes) || '0',
                    })}
                  </p>
                )}
                <p>
                  {t('Type {name} to confirm.', {
                    name: confirmName,
                  })}
                </p>
                <Input
                  value={typedName}
                  onChange={(event) => setTypedName(event.target.value)}
                  placeholder={confirmName}
                  autoFocus
                  disabled={summaryLoading || !!summaryError}
                />
              </>
            )}
            {(phase === 'running' || phase === 'done') && (
              <>
                <div className={styles['delete-progress-label']}>
                  {t('{done} of {total}', {
                    done: progress.done,
                    total: progress.total,
                  })}
                </div>
                <Progress
                  percent={
                    progress.total
                      ? Math.round((progress.done / progress.total) * 100)
                      : 0
                  }
                  status={
                    phase === 'running'
                      ? 'active'
                      : failures.length
                      ? 'exception'
                      : 'success'
                  }
                />
                {!!failures.length && (
                  <div className={styles['delete-failures']}>
                    <div className={styles['delete-failures-title']}>
                      {t('Failed versions')}
                    </div>
                    <ul>
                      {failures.map((item) => (
                        <li key={getVersionKey(item.row)}>
                          <div className={styles['delete-failure-row']}>
                            <code>{getVersionId(item.row)}</code>
                            <Button
                              size="small"
                              danger
                              disabled={phase === 'running' || !!retryingKey}
                              loading={retryingKey === getVersionKey(item.row)}
                              onClick={() => handleRetryOne(item)}
                            >
                              {t('Retry')}
                            </Button>
                          </div>
                          <span>{item.error}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      <div className={styles['delete-all-buttons']}>{footerButtons}</div>
    </Modal>
  );
}

export function confirmDeleteVersion(content, onOk) {
  Confirm.confirm({
    title: t('Delete version'),
    content,
    okText: t('Confirm'),
    cancelText: t('Cancel'),
    autoFocusButton: 'cancel',
    onOk,
  });
}

export const markerDeleteContent = (name) =>
  t('Delete this delete marker for {name}? This does not restore the object.', {
    name,
  });

export const versionDeleteContent = (name) =>
  t('Permanently delete this version of {name}?', { name });
