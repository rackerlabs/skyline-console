import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Input,
  Modal,
  Progress,
  Skeleton,
  Typography,
} from 'antd';
import { isDeleteMarker } from 'resources/swift/object-version';
import { getSwiftErrorBody } from 'resources/swift/versioning';
import { CONTAINER_VERSION_DELETE_LIMIT } from 'stores/swift/container';
import { bytesFilter } from 'utils';

function DeletionTotals({ rows }) {
  const currentObjects = new Set();
  const totalBytes = rows.reduce((total, row) => {
    if (row.is_latest && !isDeleteMarker(row)) {
      currentObjects.add(row.name);
    }
    return total + (Number(row.bytes) || 0);
  }, 0);
  const totals = [
    [t('Versions to delete'), rows.length.toLocaleString()],
    [t('Current objects'), currentObjects.size.toLocaleString()],
    [t('Total size'), bytesFilter(totalBytes)],
  ];

  return (
    <Card size="small" style={{ marginBottom: 16 }}>
      <dl
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))',
          gap: 12,
          margin: 0,
        }}
      >
        {totals.map(([label, value]) => (
          <div key={label}>
            <dt>
              <Typography.Text type="secondary">{label}</Typography.Text>
            </dt>
            <dd style={{ margin: 0, fontSize: 16 }}>
              <strong>{value}</strong>
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function DeleteWithCli() {
  const steps = [
    {
      description: t('Suspend versioning.'),
      command:
        'curl -fsS -X POST -H "X-Auth-Token: $TOKEN" -H "X-Versions-Enabled: false" "$CONTAINER_URL"',
    },
    {
      description: t('List the first page of object versions.'),
      command:
        'curl -fsS -G -H "X-Auth-Token: $TOKEN" "$CONTAINER_URL" --data-urlencode "versions=" --data-urlencode "format=json" --data-urlencode "limit=1000"',
    },
    {
      description: t(
        'For each row, URL-encode its object name and delete its version ID, including delete markers and null version IDs. Repeat the listing and deletion steps until the listing is empty.'
      ),
      command:
        'curl -fsS -G -X DELETE -H "X-Auth-Token: $TOKEN" "$CONTAINER_URL/$ENCODED_OBJECT_NAME" --data-urlencode "version-id=$VERSION_ID"',
    },
    {
      description: t('Delete the container.'),
      command: 'curl -fsS -X DELETE -H "X-Auth-Token: $TOKEN" "$CONTAINER_URL"',
    },
  ];

  return (
    <>
      <p>
        {t(
          'This container holds more than {limit} versions. Use the Swift API from the command line to delete it.',
          {
            limit: CONTAINER_VERSION_DELETE_LIMIT.toLocaleString(),
          }
        )}
      </p>
      <p>
        {t(
          'Set TOKEN to a Swift auth token and CONTAINER_URL to the Swift storage URL followed by the URL-encoded container name.'
        )}
      </p>
      <ol>
        {steps.map(({ description, command }) => (
          <li key={command}>
            {description}
            <Typography.Paragraph code copyable>
              {command}
            </Typography.Paragraph>
          </li>
        ))}
      </ol>
      <a
        href="https://docs.openstack.org/swift/latest/middleware.html#object-versioning-api"
        target="_blank"
        rel="noreferrer"
      >
        {t('Swift object versioning documentation')}
      </a>
    </>
  );
}

export default function DeleteVersionedContainer({
  name,
  store,
  onClose,
  onDeleted,
}) {
  const [phase, setPhase] = useState('conflict');
  const [rows, setRows] = useState([]);
  const [typedName, setTypedName] = useState('');
  const [progress, setProgress] = useState({ completed: 0, removed: 0 });
  const [suspended, setSuspended] = useState(false);
  const [error, setError] = useState('');
  const run = useRef(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const openWizard = async () => {
    setPhase('loading');
    try {
      const versions = await store.loadVersionsForDeletion(name);
      if (mounted.current) {
        setRows(versions);
        setPhase(
          versions.length > CONTAINER_VERSION_DELETE_LIMIT ? 'cli' : 'confirm'
        );
      }
    } catch (failure) {
      if (mounted.current) {
        setError(getSwiftErrorBody(failure) || t('Unable to load versions.'));
        setPhase('load-error');
      }
    }
  };

  const confirmDelete = async () => {
    if (phase !== 'confirm' || typedName !== name || run.current) {
      return;
    }
    const operation = { cancelled: false };
    run.current = operation;
    const shouldStop = () => operation.cancelled || !mounted.current;

    setPhase('running');
    try {
      await store.updateVersioning(name, false);
      if (mounted.current) {
        setSuspended(true);
      }
      if (!shouldStop()) {
        await store.deleteStoredVersions(name, rows, {
          onProgress: (value) => {
            if (mounted.current) {
              setProgress(value);
            }
          },
          shouldStop,
        });
      }
      if (!mounted.current) {
        return;
      }
      if (operation.cancelled) {
        setPhase('cancelled');
        return;
      }
      setPhase('deleting-container');
      await store.deleteContainer(name);
      if (mounted.current) {
        onDeleted();
      }
    } catch (failure) {
      if (mounted.current) {
        setError(getSwiftErrorBody(failure));
        setPhase(operation.cancelled ? 'cancelled' : 'error');
      }
    }
  };

  const cancelRun = () => {
    run.current.cancelled = true;
    setPhase('cancelling');
  };

  const deleteLabel = t('Delete versions and container');
  const isRunning = ['running', 'cancelling', 'deleting-container'].includes(
    phase
  );
  const isFinished = phase === 'cancelled' || phase === 'error';
  const canConfirm = phase === 'confirm' && typedName === name;

  let footer = <Button onClick={onClose}>{t('Close')}</Button>;
  if (phase === 'conflict' || phase === 'confirm') {
    footer = (
      <>
        <Button onClick={onClose}>{t('Cancel')}</Button>
        {phase === 'conflict' ? (
          <Button type="primary" onClick={openWizard}>
            {deleteLabel}
          </Button>
        ) : (
          <Button
            type="primary"
            danger
            disabled={!canConfirm}
            onClick={confirmDelete}
          >
            {deleteLabel}
          </Button>
        )}
      </>
    );
  } else if (isRunning) {
    footer = (
      <Button onClick={cancelRun} disabled={phase !== 'running'}>
        {t('Cancel')}
      </Button>
    );
  }

  return (
    <Modal
      title={
        phase === 'conflict'
          ? t('This container still holds stored versions')
          : deleteLabel
      }
      visible
      onCancel={onClose}
      closable={!isRunning}
      keyboard={!isRunning}
      maskClosable={false}
      footer={footer}
    >
      <p style={{ overflowWrap: 'anywhere' }}>
        <Typography.Text type="secondary">
          {t('Container Name')}
        </Typography.Text>
        <br />
        <Typography.Text strong style={{ fontSize: 16 }}>
          {name}
        </Typography.Text>
      </p>
      {phase === 'loading' && <Skeleton active />}
      {phase === 'load-error' && (
        <Alert type="error" showIcon message={error} />
      )}
      {phase === 'cli' && <DeleteWithCli />}
      {phase === 'confirm' && (
        <>
          <DeletionTotals rows={rows} />
          <p>
            {t(
              'This permanently deletes the container and every version, including current objects and delete markers.'
            )}
          </p>
          <label htmlFor="delete-versioned-container-name">
            {t('Type the container name to confirm.')}
          </label>
          <Input
            id="delete-versioned-container-name"
            value={typedName}
            onChange={(event) => setTypedName(event.target.value)}
            autoComplete="off"
          />
        </>
      )}
      {isRunning && (
        <div aria-live="polite">
          {phase === 'cancelling' && (
            <p>{t('Waiting for deletions in progress to finish.')}</p>
          )}
          {phase === 'deleting-container' && (
            <p>{t('Deleting the container.')}</p>
          )}
          <strong>
            {t('{done} of {total}', {
              done: progress.completed,
              total: rows.length,
            })}
          </strong>
          <Progress
            percent={
              rows.length
                ? Math.round((progress.completed / rows.length) * 100)
                : 0
            }
            status="active"
          />
        </div>
      )}
      {isFinished && (
        <>
          {phase === 'cancelled' && <p>{t('Deletion canceled.')}</p>}
          <p>
            <strong>
              {t('{count} versions removed.', { count: progress.removed })}
            </strong>
          </p>
          {suspended && <p>{t('Versioning remains Suspended.')}</p>}
          {error && <Alert type="error" showIcon message={error} />}
        </>
      )}
    </Modal>
  );
}
