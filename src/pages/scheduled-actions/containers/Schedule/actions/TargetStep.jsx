import { inject, observer } from 'mobx-react';
import Base from 'components/Form';
import { ExecutionProfileStore } from 'stores/qonos/execution-profile';
import { ServerStore } from 'stores/nova/instance';
import { VolumeStore } from 'stores/cinder/volume';
import { InstancesStore } from 'stores/trove/instances';
import { instanceSelectTablePropsBackend } from 'resources/nova/instance';
import { volumeSelectTablePropsBackend } from 'resources/cinder/volume';
import {
  ACTION_TYPES,
  actionTypeOptions,
  databaseInstanceColumns,
  executionProfileColumns,
  fetchExecutionProfilesForProject,
  getVolumeBackupActionTip,
  isDatabaseBackupAction,
  isServerSnapshotAction,
  isVolumeBackupAction,
} from 'resources/qonos';

export class TargetStep extends Base {
  init() {
    this.profileStore = new ExecutionProfileStore();
    this.serverStore = new ServerStore();
    this.volumeStore = new VolumeStore();
    this.databaseStore = new InstancesStore();
    this.databaseStore.fetchList();
    const { user, projectId } = this.props.rootStore || {};
    fetchExecutionProfilesForProject(
      this.profileStore,
      user?.user?.id,
      user?.project?.id || projectId
    );
  }

  get name() {
    return t('Schedule target config');
  }

  get isStep() {
    return true;
  }

  allowed = () => Promise.resolve();

  get nameForStateUpdate() {
    return ['action_type'];
  }

  get defaultValue() {
    return {
      action_type: ACTION_TYPES.SERVER_SNAPSHOT,
    };
  }

  get actionType() {
    return (
      this.state.action_type ||
      this.props.context?.action_type ||
      ACTION_TYPES.SERVER_SNAPSHOT
    );
  }

  get formItems() {
    const showServer = isServerSnapshotAction(this.actionType);
    const showVolume = isVolumeBackupAction(this.actionType);
    const showDatabase = isDatabaseBackupAction(this.actionType);
    return [
      {
        name: 'action_type',
        label: t('Action Type'),
        type: 'select',
        options: actionTypeOptions,
        required: true,
        extra: getVolumeBackupActionTip(this.actionType),
      },
      {
        name: 'server',
        label: t('Instance'),
        type: 'select-table',
        backendPageStore: this.serverStore,
        backendPageFunc: 'fetchListByPage',
        rowKey: 'id',
        required: showServer,
        hidden: !showServer,
        selectedLabel: t('Instance'),
        ...instanceSelectTablePropsBackend,
      },
      {
        name: 'volume',
        label: t('Volume'),
        type: 'select-table',
        backendPageStore: this.volumeStore,
        backendPageFunc: 'fetchListByPage',
        rowKey: 'id',
        required: showVolume,
        hidden: !showVolume,
        selectedLabel: t('Volume'),
        ...volumeSelectTablePropsBackend,
      },
      {
        name: 'database_instance',
        label: t('Database Instance'),
        type: 'select-table',
        data: this.databaseStore.list.data,
        isLoading: this.databaseStore.list.isLoading,
        columns: databaseInstanceColumns,
        filterParams: [{ label: t('Name'), name: 'name' }],
        rowKey: 'id',
        required: showDatabase,
        hidden: !showDatabase,
        selectedLabel: t('Database Instance'),
      },
      {
        name: 'execution_profile',
        label: t('Execution Profile'),
        type: 'select-table',
        data: this.profileStore.list.data,
        isLoading: this.profileStore.list.isLoading,
        columns: executionProfileColumns,
        filterParams: [{ label: t('Name'), name: 'name' }],
        disabledFunc: (record) => !record.enabled,
        required: true,
        selectedLabel: t('Execution Profile'),
      },
    ];
  }
}

export default inject('rootStore')(observer(TargetStep));
