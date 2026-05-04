'use strict';

const {
  ListClustersCommand, DescribeClustersCommand,
  ListServicesCommand, DescribeServicesCommand, UpdateServiceCommand,
  ListTasksCommand, DescribeTasksCommand, StopTaskCommand, RunTaskCommand,
  ListTaskDefinitionsCommand, DescribeTaskDefinitionCommand,
  RegisterTaskDefinitionCommand, DeregisterTaskDefinitionCommand,
  CreateClusterCommand, DeleteClusterCommand,
  ListContainerInstancesCommand, DescribeContainerInstancesCommand,
  ExecuteCommandCommand,
} = require('@aws-sdk/client-ecs');
const { ecsClient } = require('../config/aws');
const logger        = require('../utils/logger');

/**
 * ECS Service
 * Patterns: cluster management, service scaling, task execution,
 *           task definition management, container exec (ECS Exec),
 *           Fargate task runs
 */
const ECSService = {

  // ── Clusters ──────────────────────────────────────────────────────────────

  async listClusters() {
    const { clusterArns } = await ecsClient.send(new ListClustersCommand({}));
    if (!clusterArns?.length) return [];
    const { clusters } = await ecsClient.send(new DescribeClustersCommand({ clusters: clusterArns, include: ['SETTINGS', 'STATISTICS'] }));
    return (clusters || []).map((c) => ({
      name:              c.clusterName,
      arn:               c.clusterArn,
      status:            c.status,
      activeServices:    c.activeServicesCount,
      runningTasks:      c.runningTasksCount,
      pendingTasks:      c.pendingTasksCount,
      registeredInstances: c.registeredContainerInstancesCount,
    }));
  },

  async createCluster({ name, capacityProviders = ['FARGATE', 'FARGATE_SPOT'], tags = {} }) {
    const { cluster } = await ecsClient.send(new CreateClusterCommand({
      clusterName:       name,
      capacityProviders,
      tags: Object.entries(tags).map(([key, value]) => ({ key, value })),
    }));
    logger.info('ECS cluster created', { name, arn: cluster?.clusterArn });
    return cluster;
  },

  // ── Services ──────────────────────────────────────────────────────────────

  async listServices(cluster) {
    const { serviceArns } = await ecsClient.send(new ListServicesCommand({ cluster }));
    if (!serviceArns?.length) return [];
    const { services } = await ecsClient.send(new DescribeServicesCommand({ cluster, services: serviceArns }));
    return (services || []).map((s) => ({
      name:             s.serviceName,
      arn:              s.serviceArn,
      status:           s.status,
      desiredCount:     s.desiredCount,
      runningCount:     s.runningCount,
      pendingCount:     s.pendingCount,
      taskDefinition:   s.taskDefinition,
      launchType:       s.launchType,
      loadBalancers:    s.loadBalancers,
      deployments:      (s.deployments || []).length,
    }));
  },

  async updateServiceDesiredCount({ cluster, service, desiredCount }) {
    const { service: updated } = await ecsClient.send(new UpdateServiceCommand({
      cluster,
      service,
      desiredCount,
    }));
    logger.info('ECS service scaled', { service, desiredCount });
    return { name: updated?.serviceName, desiredCount: updated?.desiredCount };
  },

  async updateServiceImage({ cluster, service, containerName, imageTag }) {
    const services = await ECSService.listServices(cluster);
    const svc = services.find((s) => s.name === service);
    if (!svc) throw new Error(`Service ${service} not found`);
    // Force new deployment with latest task definition
    const { service: updated } = await ecsClient.send(new UpdateServiceCommand({
      cluster,
      service,
      forceNewDeployment: true,
    }));
    logger.info('ECS service deployment triggered', { service, cluster });
    return updated;
  },

  // ── Tasks ─────────────────────────────────────────────────────────────────

  async listTasks({ cluster, serviceName, status = 'RUNNING' } = {}) {
    const { taskArns } = await ecsClient.send(new ListTasksCommand({
      cluster,
      ...(serviceName && { serviceName }),
      desiredStatus: status,
    }));
    if (!taskArns?.length) return [];
    const { tasks } = await ecsClient.send(new DescribeTasksCommand({ cluster, tasks: taskArns }));
    return (tasks || []).map((t) => ({
      taskArn:        t.taskArn,
      taskDefinition: t.taskDefinitionArn,
      lastStatus:     t.lastStatus,
      desiredStatus:  t.desiredStatus,
      cpu:            t.cpu,
      memory:         t.memory,
      launchType:     t.launchType,
      startedAt:      t.startedAt,
      group:          t.group,
      containers:     (t.containers || []).map((c) => ({
        name:        c.name,
        image:       c.image,
        status:      c.lastStatus,
        exitCode:    c.exitCode,
        healthStatus: c.healthStatus,
      })),
    }));
  },

  async runTask({ cluster, taskDefinition, count = 1, launchType = 'FARGATE', subnets, securityGroups, assignPublicIp = 'ENABLED', overrides, tags = {} }) {
    const { tasks, failures } = await ecsClient.send(new RunTaskCommand({
      cluster,
      taskDefinition,
      count,
      launchType,
      networkConfiguration: {
        awsvpcConfiguration: {
          subnets:        subnets || [],
          securityGroups: securityGroups || [],
          assignPublicIp,
        },
      },
      ...(overrides && { overrides }),
      tags: Object.entries(tags).map(([key, value]) => ({ key, value })),
    }));

    if (failures?.length) {
      logger.error('ECS task run failures', { failures });
    }
    logger.info('ECS task(s) started', { count, taskDefinition });
    return { tasks: tasks || [], failures: failures || [] };
  },

  async stopTask({ cluster, taskArn, reason }) {
    const { task } = await ecsClient.send(new StopTaskCommand({ cluster, task: taskArn, reason }));
    logger.info('ECS task stopped', { taskArn, reason });
    return task;
  },

  // ── Task Definitions ──────────────────────────────────────────────────────

  async listTaskDefinitions({ familyPrefix, status = 'ACTIVE' } = {}) {
    const { taskDefinitionArns } = await ecsClient.send(new ListTaskDefinitionsCommand({
      ...(familyPrefix && { familyPrefix }),
      status,
    }));
    return taskDefinitionArns || [];
  },

  async describeTaskDefinition(taskDefinition) {
    const { taskDefinition: td } = await ecsClient.send(
      new DescribeTaskDefinitionCommand({ taskDefinition, include: ['TAGS'] }),
    );
    return {
      family:        td?.family,
      revision:      td?.revision,
      status:        td?.status,
      cpu:           td?.cpu,
      memory:        td?.memory,
      networkMode:   td?.networkMode,
      requiresCompat: td?.requiresCompatibilities,
      containers:    (td?.containerDefinitions || []).map((c) => ({
        name:         c.name,
        image:        c.image,
        cpu:          c.cpu,
        memory:       c.memory,
        portMappings: c.portMappings,
        environment:  c.environment,
        logConfig:    c.logConfiguration,
      })),
    };
  },

  async registerTaskDefinition({ family, cpu, memory, networkMode = 'awsvpc', executionRoleArn, taskRoleArn, containers, volumes = [] }) {
    const { taskDefinition } = await ecsClient.send(new RegisterTaskDefinitionCommand({
      family,
      cpu:                     String(cpu),
      memory:                  String(memory),
      networkMode,
      requiresCompatibilities: ['FARGATE'],
      executionRoleArn,
      taskRoleArn,
      containerDefinitions:    containers,
      volumes,
    }));
    logger.info('ECS task definition registered', { family, revision: taskDefinition?.revision });
    return `${taskDefinition?.family}:${taskDefinition?.revision}`;
  },

  // ── ECS Exec (interactive container sessions) ─────────────────────────────
  async execCommand({ cluster, taskArn, containerName, command = '/bin/bash', interactive = true }) {
    const { session } = await ecsClient.send(new ExecuteCommandCommand({
      cluster,
      task:          taskArn,
      container:     containerName,
      command,
      interactive,
    }));
    logger.info('ECS exec session started', { taskArn, containerName });
    return session;
  },
};

module.exports = ECSService;
