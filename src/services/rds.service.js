'use strict';

const {
  DescribeDBInstancesCommand, CreateDBInstanceCommand,
  ModifyDBInstanceCommand, DeleteDBInstanceCommand,
  RebootDBInstanceCommand, StopDBInstanceCommand, StartDBInstanceCommand,
  CreateDBSnapshotCommand, DescribeDBSnapshotsCommand,
  RestoreDBInstanceFromDBSnapshotCommand, DeleteDBSnapshotCommand,
  DescribeDBParameterGroupsCommand, DescribeDBEngineVersionsCommand,
  DescribeOrderableDBInstanceOptionsCommand,
  ListTagsForResourceCommand,
  DescribeEventsCommand,
  CreateDBInstanceReadReplicaCommand,
  FailoverDBClusterCommand, DescribeDBClustersCommand,
} = require('@aws-sdk/client-rds');
const { rdsClient } = require('../config/aws');
const logger        = require('../utils/logger');

/**
 * RDS Service
 * Patterns: instance lifecycle, snapshots, read replicas,
 *           parameter groups, event subscriptions, multi-AZ, clusters
 */
const RDSService = {

  // ── Instances ─────────────────────────────────────────────────────────────

  async listInstances() {
    const { DBInstances } = await rdsClient.send(new DescribeDBInstancesCommand({}));
    return (DBInstances || []).map(RDSService._mapInstance);
  },

  async getInstance(dbInstanceIdentifier) {
    const { DBInstances } = await rdsClient.send(
      new DescribeDBInstancesCommand({ DBInstanceIdentifier: dbInstanceIdentifier }),
    );
    return DBInstances?.[0] ? RDSService._mapInstance(DBInstances[0]) : null;
  },

  async createInstance({
    identifier, engine, engineVersion, instanceClass,
    dbName, masterUsername, masterPassword,
    allocatedStorage = 20, storageType = 'gp3', multiAZ = false,
    vpcSecurityGroupIds, dbSubnetGroupName, publiclyAccessible = false,
    backupRetentionPeriod = 7, deletionProtection = true, tags = {},
  }) {
    const { DBInstance } = await rdsClient.send(new CreateDBInstanceCommand({
      DBInstanceIdentifier:     identifier,
      Engine:                   engine,
      EngineVersion:            engineVersion,
      DBInstanceClass:          instanceClass,
      DBName:                   dbName,
      MasterUsername:           masterUsername,
      MasterUserPassword:       masterPassword,
      AllocatedStorage:         allocatedStorage,
      StorageType:              storageType,
      MultiAZ:                  multiAZ,
      VpcSecurityGroupIds:      vpcSecurityGroupIds,
      DBSubnetGroupName:        dbSubnetGroupName,
      PubliclyAccessible:       publiclyAccessible,
      BackupRetentionPeriod:    backupRetentionPeriod,
      DeletionProtection:       deletionProtection,
      StorageEncrypted:         true,
      Tags: Object.entries(tags).map(([Key, Value]) => ({ Key, Value })),
    }));
    logger.info('RDS instance creation initiated', { identifier, engine });
    return RDSService._mapInstance(DBInstance);
  },

  async modifyInstance({ identifier, instanceClass, applyImmediately = false, multiAZ, backupRetentionPeriod }) {
    const { DBInstance } = await rdsClient.send(new ModifyDBInstanceCommand({
      DBInstanceIdentifier:  identifier,
      ApplyImmediately:      applyImmediately,
      ...(instanceClass          && { DBInstanceClass: instanceClass }),
      ...(multiAZ !== undefined  && { MultiAZ: multiAZ }),
      ...(backupRetentionPeriod  && { BackupRetentionPeriod: backupRetentionPeriod }),
    }));
    logger.info('RDS instance modified', { identifier });
    return RDSService._mapInstance(DBInstance);
  },

  async stopInstance(identifier) {
    const { DBInstance } = await rdsClient.send(new StopDBInstanceCommand({ DBInstanceIdentifier: identifier }));
    logger.info('RDS instance stopped', { identifier });
    return { status: DBInstance?.DBInstanceStatus };
  },

  async startInstance(identifier) {
    const { DBInstance } = await rdsClient.send(new StartDBInstanceCommand({ DBInstanceIdentifier: identifier }));
    logger.info('RDS instance started', { identifier });
    return { status: DBInstance?.DBInstanceStatus };
  },

  async rebootInstance(identifier, forceFailover = false) {
    await rdsClient.send(new RebootDBInstanceCommand({ DBInstanceIdentifier: identifier, ForceFailover: forceFailover }));
    logger.info('RDS instance rebooting', { identifier, forceFailover });
  },

  async deleteInstance({ identifier, skipFinalSnapshot = false, finalSnapshotId }) {
    await rdsClient.send(new DeleteDBInstanceCommand({
      DBInstanceIdentifier:      identifier,
      SkipFinalSnapshot:         skipFinalSnapshot,
      ...(finalSnapshotId && { FinalDBSnapshotIdentifier: finalSnapshotId }),
    }));
    logger.warn('RDS instance deletion initiated', { identifier });
  },

  // ── Snapshots ─────────────────────────────────────────────────────────────

  async createSnapshot({ instanceIdentifier, snapshotIdentifier, tags = {} }) {
    const { DBSnapshot } = await rdsClient.send(new CreateDBSnapshotCommand({
      DBInstanceIdentifier: instanceIdentifier,
      DBSnapshotIdentifier: snapshotIdentifier,
      Tags: Object.entries(tags).map(([Key, Value]) => ({ Key, Value })),
    }));
    logger.info('RDS snapshot created', { snapshotIdentifier });
    return { id: DBSnapshot?.DBSnapshotIdentifier, status: DBSnapshot?.Status };
  },

  async listSnapshots({ instanceIdentifier, snapshotType = 'manual' } = {}) {
    const { DBSnapshots } = await rdsClient.send(new DescribeDBSnapshotsCommand({
      ...(instanceIdentifier && { DBInstanceIdentifier: instanceIdentifier }),
      SnapshotType: snapshotType,
    }));
    return (DBSnapshots || []).map((s) => ({
      id:           s.DBSnapshotIdentifier,
      instanceId:   s.DBInstanceIdentifier,
      status:       s.Status,
      engine:       s.Engine,
      createdAt:    s.SnapshotCreateTime,
      allocatedGiB: s.AllocatedStorage,
      encrypted:    s.Encrypted,
    }));
  },

  async restoreFromSnapshot({ snapshotIdentifier, newInstanceIdentifier, instanceClass, multiAZ = false }) {
    const { DBInstance } = await rdsClient.send(new RestoreDBInstanceFromDBSnapshotCommand({
      DBSnapshotIdentifier: snapshotIdentifier,
      DBInstanceIdentifier: newInstanceIdentifier,
      DBInstanceClass:      instanceClass,
      MultiAZ:              multiAZ,
    }));
    logger.info('RDS restore from snapshot initiated', { snapshotIdentifier, newInstanceIdentifier });
    return RDSService._mapInstance(DBInstance);
  },

  // ── Read Replicas ─────────────────────────────────────────────────────────

  async createReadReplica({ sourceIdentifier, replicaIdentifier, instanceClass, region, multiAZ = false }) {
    const { DBInstance } = await rdsClient.send(new CreateDBInstanceReadReplicaCommand({
      DBInstanceIdentifier:       replicaIdentifier,
      SourceDBInstanceIdentifier: sourceIdentifier,
      DBInstanceClass:            instanceClass,
      ...(region && { SourceRegion: region }),
      MultiAZ: multiAZ,
    }));
    logger.info('RDS read replica created', { replicaIdentifier, sourceIdentifier });
    return RDSService._mapInstance(DBInstance);
  },

  // ── Events ────────────────────────────────────────────────────────────────

  async getEvents({ sourceType = 'db-instance', sourceIdentifier, durationMinutes = 60 } = {}) {
    const { Events } = await rdsClient.send(new DescribeEventsCommand({
      SourceType:       sourceType,
      ...(sourceIdentifier && { SourceIdentifier: sourceIdentifier }),
      Duration:         durationMinutes,
    }));
    return (Events || []).map((e) => ({
      source:    e.SourceIdentifier,
      category:  e.EventCategories,
      message:   e.Message,
      date:      e.Date,
    }));
  },

  // ── Engine info ───────────────────────────────────────────────────────────

  async listEngineVersions(engine = 'mysql') {
    const { DBEngineVersions } = await rdsClient.send(new DescribeDBEngineVersionsCommand({
      Engine:                   engine,
      ListSupportedCharacterSets: false,
    }));
    return (DBEngineVersions || []).map((v) => ({
      engine:  v.Engine,
      version: v.EngineVersion,
      status:  v.Status,
    }));
  },

  _mapInstance: (i) => ({
    id:              i?.DBInstanceIdentifier,
    class:           i?.DBInstanceClass,
    engine:          i?.Engine,
    engineVersion:   i?.EngineVersion,
    status:          i?.DBInstanceStatus,
    endpoint:        i?.Endpoint?.Address ? `${i.Endpoint.Address}:${i.Endpoint.Port}` : null,
    multiAZ:         i?.MultiAZ,
    storageGiB:      i?.AllocatedStorage,
    encrypted:       i?.StorageEncrypted,
    backupWindow:    i?.PreferredBackupWindow,
    maintenanceWindow: i?.PreferredMaintenanceWindow,
    deletionProtection: i?.DeletionProtection,
    createdAt:       i?.InstanceCreateTime,
    vpcId:           i?.DBSubnetGroup?.VpcId,
  }),
};

module.exports = RDSService;
