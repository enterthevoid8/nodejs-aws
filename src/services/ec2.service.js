'use strict';

const {
  DescribeInstancesCommand, StartInstancesCommand, StopInstancesCommand,
  RebootInstancesCommand, TerminateInstancesCommand,
  DescribeInstanceStatusCommand, RunInstancesCommand,
  CreateImageCommand, DescribeImagesCommand, DeregisterImageCommand,
  CreateSnapshotCommand, DescribeSnapshotsCommand, DeleteSnapshotCommand,
  DescribeSecurityGroupsCommand, CreateSecurityGroupCommand,
  AuthorizeSecurityGroupIngressCommand, RevokeSecurityGroupIngressCommand,
  DescribeKeyPairsCommand, CreateKeyPairCommand, DeleteKeyPairCommand,
  DescribeVpcsCommand, DescribeSubnetsCommand, DescribeInternetGatewaysCommand,
  DescribeAddressesCommand, AllocateAddressCommand, AssociateAddressCommand,
  GetConsoleOutputCommand, DescribeRegionsCommand, DescribeAvailabilityZonesCommand,
  DescribeInstanceTypesCommand,
} = require('@aws-sdk/client-ec2');
const { ec2Client } = require('../config/aws');
const logger        = require('../utils/logger');

/**
 * EC2 Service
 * Patterns: list/describe instances, start/stop/reboot, AMI management,
 *           EBS snapshots, security groups, key pairs, VPC, Elastic IPs
 */
const EC2Service = {

  // ── Instance operations ───────────────────────────────────────────────────

  async listInstances({ filters = [], maxResults = 100 } = {}) {
    const { Reservations } = await ec2Client.send(new DescribeInstancesCommand({
      Filters:    filters,
      MaxResults: maxResults,
    }));
    return (Reservations || []).flatMap((r) =>
      (r.Instances || []).map((i) => ({
        id:           i.InstanceId,
        type:         i.InstanceType,
        state:        i.State?.Name,
        publicIp:     i.PublicIpAddress,
        privateIp:    i.PrivateIpAddress,
        launchTime:   i.LaunchTime,
        az:           i.Placement?.AvailabilityZone,
        tags:         EC2Service._tags(i.Tags),
        imageId:      i.ImageId,
        keyName:      i.KeyName,
        vpcId:        i.VpcId,
        subnetId:     i.SubnetId,
        securityGroups: (i.SecurityGroups || []).map((g) => ({ id: g.GroupId, name: g.GroupName })),
      })),
    );
  },

  async getInstance(instanceId) {
    const instances = await EC2Service.listInstances({ filters: [{ Name: 'instance-id', Values: [instanceId] }] });
    return instances[0] || null;
  },

  async startInstances(instanceIds) {
    const { StartingInstances } = await ec2Client.send(new StartInstancesCommand({
      InstanceIds: Array.isArray(instanceIds) ? instanceIds : [instanceIds],
    }));
    logger.info('EC2 instances starting', { ids: instanceIds });
    return StartingInstances || [];
  },

  async stopInstances(instanceIds, force = false) {
    const { StoppingInstances } = await ec2Client.send(new StopInstancesCommand({
      InstanceIds: Array.isArray(instanceIds) ? instanceIds : [instanceIds],
      Force:       force,
    }));
    logger.info('EC2 instances stopping', { ids: instanceIds, force });
    return StoppingInstances || [];
  },

  async rebootInstances(instanceIds) {
    await ec2Client.send(new RebootInstancesCommand({
      InstanceIds: Array.isArray(instanceIds) ? instanceIds : [instanceIds],
    }));
    logger.info('EC2 instances rebooting', { ids: instanceIds });
  },

  async describeInstanceStatus(instanceIds) {
    const { InstanceStatuses } = await ec2Client.send(new DescribeInstanceStatusCommand({
      InstanceIds:         Array.isArray(instanceIds) ? instanceIds : [instanceIds],
      IncludeAllInstances: true,
    }));
    return (InstanceStatuses || []).map((s) => ({
      id:              s.InstanceId,
      state:           s.InstanceState?.Name,
      systemStatus:    s.SystemStatus?.Status,
      instanceStatus:  s.InstanceStatus?.Status,
    }));
  },

  async runInstance({ imageId, instanceType, keyName, securityGroupIds, subnetId, userData, tags = {}, minCount = 1, maxCount = 1 }) {
    const { Instances } = await ec2Client.send(new RunInstancesCommand({
      ImageId:          imageId,
      InstanceType:     instanceType,
      KeyName:          keyName,
      SecurityGroupIds: securityGroupIds,
      SubnetId:         subnetId,
      MinCount:         minCount,
      MaxCount:         maxCount,
      ...(userData && { UserData: Buffer.from(userData).toString('base64') }),
      TagSpecifications: Object.keys(tags).length ? [{
        ResourceType: 'instance',
        Tags: Object.entries(tags).map(([Key, Value]) => ({ Key, Value })),
      }] : undefined,
    }));
    logger.info('EC2 instance launched', { imageId, instanceType });
    return Instances?.[0] || null;
  },

  async getConsoleOutput(instanceId) {
    const { Output } = await ec2Client.send(new GetConsoleOutputCommand({ InstanceId: instanceId }));
    return Output ? Buffer.from(Output, 'base64').toString('utf8') : '';
  },

  // ── AMI management ────────────────────────────────────────────────────────

  async createImage({ instanceId, name, description, noReboot = false }) {
    const { ImageId } = await ec2Client.send(new CreateImageCommand({
      InstanceId:  instanceId,
      Name:        name,
      Description: description,
      NoReboot:    noReboot,
    }));
    logger.info('AMI created', { imageId: ImageId, instanceId });
    return ImageId;
  },

  async listImages({ owners = ['self'], filters = [] } = {}) {
    const { Images } = await ec2Client.send(new DescribeImagesCommand({ Owners: owners, Filters: filters }));
    return (Images || []).map((i) => ({
      id:           i.ImageId,
      name:         i.Name,
      state:        i.State,
      description:  i.Description,
      creationDate: i.CreationDate,
      architecture: i.Architecture,
      platform:     i.Platform,
      rootDevice:   i.RootDeviceType,
    }));
  },

  // ── EBS Snapshots ─────────────────────────────────────────────────────────

  async createSnapshot({ volumeId, description, tags = {} }) {
    const { SnapshotId } = await ec2Client.send(new CreateSnapshotCommand({
      VolumeId:    volumeId,
      Description: description,
      TagSpecifications: Object.keys(tags).length ? [{
        ResourceType: 'snapshot',
        Tags: Object.entries(tags).map(([Key, Value]) => ({ Key, Value })),
      }] : undefined,
    }));
    logger.info('EBS snapshot created', { snapshotId: SnapshotId, volumeId });
    return SnapshotId;
  },

  async listSnapshots({ ownerIds = ['self'] } = {}) {
    const { Snapshots } = await ec2Client.send(new DescribeSnapshotsCommand({ OwnerIds: ownerIds }));
    return (Snapshots || []).map((s) => ({
      id:          s.SnapshotId,
      volumeId:    s.VolumeId,
      state:       s.State,
      startTime:   s.StartTime,
      progress:    s.Progress,
      volumeSize:  s.VolumeSize,
      description: s.Description,
      encrypted:   s.Encrypted,
    }));
  },

  // ── Security Groups ───────────────────────────────────────────────────────

  async listSecurityGroups(vpcId) {
    const { SecurityGroups } = await ec2Client.send(new DescribeSecurityGroupsCommand({
      Filters: vpcId ? [{ Name: 'vpc-id', Values: [vpcId] }] : undefined,
    }));
    return (SecurityGroups || []).map((g) => ({
      id:          g.GroupId,
      name:        g.GroupName,
      description: g.Description,
      vpcId:       g.VpcId,
      ingress:     g.IpPermissions,
      egress:      g.IpPermissionsEgress,
    }));
  },

  async createSecurityGroup({ name, description, vpcId }) {
    const { GroupId } = await ec2Client.send(new CreateSecurityGroupCommand({
      GroupName:   name,
      Description: description,
      VpcId:       vpcId,
    }));
    logger.info('Security group created', { groupId: GroupId, name });
    return GroupId;
  },

  async authorizeIngress({ groupId, protocol = 'tcp', port, cidr = '0.0.0.0/0', description = '' }) {
    await ec2Client.send(new AuthorizeSecurityGroupIngressCommand({
      GroupId: groupId,
      IpPermissions: [{
        IpProtocol: protocol,
        FromPort:   port,
        ToPort:     port,
        IpRanges:   [{ CidrIp: cidr, Description: description }],
      }],
    }));
    logger.info('Ingress rule added', { groupId, protocol, port, cidr });
  },

  // ── VPC ───────────────────────────────────────────────────────────────────

  async listVPCs() {
    const { Vpcs } = await ec2Client.send(new DescribeVpcsCommand({}));
    return (Vpcs || []).map((v) => ({
      id:      v.VpcId,
      cidr:    v.CidrBlock,
      state:   v.State,
      default: v.IsDefault,
      tags:    EC2Service._tags(v.Tags),
    }));
  },

  async listSubnets(vpcId) {
    const { Subnets } = await ec2Client.send(new DescribeSubnetsCommand({
      Filters: vpcId ? [{ Name: 'vpc-id', Values: [vpcId] }] : undefined,
    }));
    return (Subnets || []).map((s) => ({
      id:        s.SubnetId,
      vpcId:     s.VpcId,
      cidr:      s.CidrBlock,
      az:        s.AvailabilityZone,
      available: s.AvailableIpAddressCount,
      public:    s.MapPublicIpOnLaunch,
    }));
  },

  // ── Key pairs ─────────────────────────────────────────────────────────────

  async listKeyPairs() {
    const { KeyPairs } = await ec2Client.send(new DescribeKeyPairsCommand({}));
    return (KeyPairs || []).map((k) => ({ name: k.KeyName, fingerprint: k.KeyFingerprint, id: k.KeyPairId }));
  },

  async createKeyPair(name) {
    const { KeyMaterial, KeyPairId } = await ec2Client.send(new CreateKeyPairCommand({ KeyName: name }));
    logger.warn('EC2 key pair created — store private key securely, it will not be shown again', { name });
    return { privateKey: KeyMaterial, keyPairId: KeyPairId };
  },

  // ── Regions & AZs ─────────────────────────────────────────────────────────

  async listRegions() {
    const { Regions } = await ec2Client.send(new DescribeRegionsCommand({ AllRegions: false }));
    return (Regions || []).map((r) => ({ name: r.RegionName, endpoint: r.Endpoint, status: r.OptInStatus }));
  },

  async listAvailabilityZones() {
    const { AvailabilityZones } = await ec2Client.send(new DescribeAvailabilityZonesCommand({}));
    return (AvailabilityZones || []).map((z) => ({ name: z.ZoneName, state: z.State, zoneId: z.ZoneId }));
  },

  _tags: (tags) => Object.fromEntries((tags || []).map((t) => [t.Key, t.Value])),
};

module.exports = EC2Service;
