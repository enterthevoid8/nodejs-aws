'use strict';

// ─────────────────────────────────────────────────────────────────────────────
//  Athena Service — interactive SQL queries on S3 data
// ─────────────────────────────────────────────────────────────────────────────
const {
  StartQueryExecutionCommand, GetQueryExecutionCommand,
  GetQueryResultsCommand, StopQueryExecutionCommand,
  ListQueryExecutionsCommand, GetNamedQueryCommand,
  CreateNamedQueryCommand, ListNamedQueriesCommand,
  ListDatabasesCommand, ListTableMetadataCommand,
  GetTableMetadataCommand,
} = require('@aws-sdk/client-athena');
const { athenaClient } = require('../config/aws');
const logger           = require('../utils/logger');

const AthenaService = {
  async startQuery({ sql, database, catalog = 'AwsDataCatalog', outputBucket, outputPrefix = 'athena-results/', workgroup = 'primary' }) {
    const { QueryExecutionId } = await athenaClient.send(new StartQueryExecutionCommand({
      QueryString:           sql,
      QueryExecutionContext: { Database: database, Catalog: catalog },
      ResultConfiguration:  {
        OutputLocation: `s3://${outputBucket}/${outputPrefix}`,
      },
      WorkGroup: workgroup,
    }));
    logger.debug('Athena query started', { queryId: QueryExecutionId, database });
    return QueryExecutionId;
  },

  async getQueryStatus(queryExecutionId) {
    const { QueryExecution } = await athenaClient.send(new GetQueryExecutionCommand({ QueryExecutionId: queryExecutionId }));
    return {
      id:          QueryExecution?.QueryExecutionId,
      state:       QueryExecution?.Status?.State,
      reason:      QueryExecution?.Status?.StateChangeReason,
      submitTime:  QueryExecution?.Status?.SubmissionDateTime,
      completedAt: QueryExecution?.Status?.CompletionDateTime,
      scannedBytes: QueryExecution?.Statistics?.DataScannedInBytes,
      executionMs:  QueryExecution?.Statistics?.TotalExecutionTimeInMillis,
    };
  },

  async getResults(queryExecutionId, { maxRows = 1000, nextToken } = {}) {
    const { ResultSet, NextToken } = await athenaClient.send(new GetQueryResultsCommand({
      QueryExecutionId: queryExecutionId,
      MaxResults:       maxRows,
      NextToken:        nextToken,
    }));

    const columns = (ResultSet?.ResultSetMetadata?.ColumnInfo || []).map((c) => ({
      name: c.Name,
      type: c.Type,
    }));

    const rows = (ResultSet?.Rows || []).slice(1) // skip header row
      .map((row) => Object.fromEntries(
        (row.Data || []).map((cell, i) => [columns[i]?.name, cell.VarCharValue]),
      ));

    return { columns, rows, nextToken: NextToken };
  },

  /** Run a query and wait for results — convenience wrapper */
  async query({ sql, database, outputBucket, maxRows = 1000, timeoutMs = 120_000 }) {
    const queryId = await AthenaService.startQuery({ sql, database, outputBucket });
    const terminal = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED']);
    const start = Date.now();

    while (Date.now() - start < timeoutMs) {
      const status = await AthenaService.getQueryStatus(queryId);
      if (terminal.has(status.state)) {
        if (status.state !== 'SUCCEEDED') {
          throw new Error(`Athena query ${status.state}: ${status.reason}`);
        }
        const results = await AthenaService.getResults(queryId, { maxRows });
        return { ...results, queryId, scannedBytes: status.scannedBytes, executionMs: status.executionMs };
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw new Error(`Athena query timed out`);
  },

  async stopQuery(queryExecutionId) {
    await athenaClient.send(new StopQueryExecutionCommand({ QueryExecutionId: queryExecutionId }));
    logger.info('Athena query stopped', { queryExecutionId });
  },

  // ── Schema exploration ────────────────────────────────────────────────────

  async listDatabases(catalog = 'AwsDataCatalog') {
    const { DatabaseList } = await athenaClient.send(new ListDatabasesCommand({ CatalogName: catalog }));
    return (DatabaseList || []).map((d) => ({ name: d.Name, description: d.Description }));
  },

  async listTables(database, catalog = 'AwsDataCatalog') {
    const { TableMetadataList } = await athenaClient.send(new ListTableMetadataCommand({
      CatalogName: catalog,
      DatabaseName: database,
    }));
    return (TableMetadataList || []).map((t) => ({
      name:       t.Name,
      tableType:  t.TableType,
      createTime: t.CreateTime,
      columns:    (t.Columns || []).map((c) => ({ name: c.Name, type: c.Type })),
    }));
  },

  // ── Named queries (saved queries) ─────────────────────────────────────────
  async saveQuery({ name, description, sql, database, workgroup = 'primary' }) {
    const { NamedQueryId } = await athenaClient.send(new CreateNamedQueryCommand({
      Name:        name,
      Description: description,
      QueryString: sql,
      Database:    database,
      WorkGroup:   workgroup,
    }));
    return NamedQueryId;
  },

  async listSavedQueries() {
    const { NamedQueryIds } = await athenaClient.send(new ListNamedQueriesCommand({}));
    return NamedQueryIds || [];
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  Glue Service — ETL jobs, crawlers, data catalog
// ─────────────────────────────────────────────────────────────────────────────
const {
  GetJobCommand, ListJobsCommand, StartJobRunCommand,
  GetJobRunCommand, GetJobRunsCommand, BatchStopJobRunCommand,
  CreateJobCommand, UpdateJobCommand, DeleteJobCommand,
  GetCrawlerCommand, ListCrawlersCommand, StartCrawlerCommand,
  StopCrawlerCommand, GetCrawlerMetricsCommand,
  GetDatabaseCommand, GetDatabasesCommand,
  GetTablesCommand, GetTableCommand,
  GetConnectionsCommand, GetConnectionCommand,
  GetPartitionsCommand,
} = require('@aws-sdk/client-glue');
const { glueClient } = require('../config/aws');

const GlueService = {
  // ── Jobs ──────────────────────────────────────────────────────────────────

  async listJobs() {
    const { JobNames } = await glueClient.send(new ListJobsCommand({}));
    return JobNames || [];
  },

  async getJob(jobName) {
    const { Job } = await glueClient.send(new GetJobCommand({ JobName: jobName }));
    return {
      name:              Job?.Name,
      description:       Job?.Description,
      role:              Job?.Role,
      command:           Job?.Command,
      maxCapacity:       Job?.MaxCapacity,
      maxRetries:        Job?.MaxRetries,
      timeout:           Job?.Timeout,
      glueVersion:       Job?.GlueVersion,
      numberOfWorkers:   Job?.NumberOfWorkers,
      workerType:        Job?.WorkerType,
      defaultArguments:  Job?.DefaultArguments,
    };
  },

  async startJob({ jobName, arguments: args = {} }) {
    const { JobRunId } = await glueClient.send(new StartJobRunCommand({
      JobName:   jobName,
      Arguments: Object.fromEntries(Object.entries(args).map(([k, v]) => [`--${k}`, String(v)])),
    }));
    logger.info('Glue job started', { jobName, runId: JobRunId });
    return JobRunId;
  },

  async getJobRun({ jobName, runId }) {
    const { JobRun } = await glueClient.send(new GetJobRunCommand({ JobName: jobName, RunId: runId }));
    return {
      id:          JobRun?.Id,
      status:      JobRun?.JobRunState,
      startedOn:   JobRun?.StartedOn,
      completedOn: JobRun?.CompletedOn,
      errorMessage: JobRun?.ErrorMessage,
      executionTime: JobRun?.ExecutionTime,
      dpu:         JobRun?.DPUSeconds,
    };
  },

  async listJobRuns(jobName) {
    const { JobRuns } = await glueClient.send(new GetJobRunsCommand({ JobName: jobName }));
    return (JobRuns || []).map((r) => ({
      id:     r.Id,
      state:  r.JobRunState,
      started: r.StartedOn,
      dpu:    r.DPUSeconds,
    }));
  },

  async createJob({ name, role, command, description, maxCapacity = 2, maxRetries = 0, timeout = 60, glueVersion = '3.0', defaultArguments = {} }) {
    await glueClient.send(new CreateJobCommand({
      Name:             name,
      Role:             role,
      Command:          command,
      Description:      description,
      MaxCapacity:      maxCapacity,
      MaxRetries:       maxRetries,
      Timeout:          timeout,
      GlueVersion:      glueVersion,
      DefaultArguments: defaultArguments,
    }));
    logger.info('Glue job created', { name });
  },

  // ── Crawlers ──────────────────────────────────────────────────────────────

  async listCrawlers() {
    const { CrawlerNames } = await glueClient.send(new ListCrawlersCommand({}));
    return CrawlerNames || [];
  },

  async getCrawler(name) {
    const { Crawler } = await glueClient.send(new GetCrawlerCommand({ Name: name }));
    return {
      name:       Crawler?.Name,
      state:      Crawler?.State,
      targets:    Crawler?.Targets,
      schedule:   Crawler?.Schedule?.ScheduleExpression,
      database:   Crawler?.DatabaseName,
      lastCrawl:  Crawler?.LastCrawl,
    };
  },

  async startCrawler(name) {
    await glueClient.send(new StartCrawlerCommand({ Name: name }));
    logger.info('Glue crawler started', { name });
  },

  async stopCrawler(name) {
    await glueClient.send(new StopCrawlerCommand({ Name: name }));
    logger.info('Glue crawler stopped', { name });
  },

  // ── Data Catalog ──────────────────────────────────────────────────────────

  async listDatabases() {
    const { DatabaseList } = await glueClient.send(new GetDatabasesCommand({}));
    return (DatabaseList || []).map((d) => ({ name: d.Name, description: d.Description, location: d.LocationUri }));
  },

  async listTables(databaseName) {
    const { TableList } = await glueClient.send(new GetTablesCommand({ DatabaseName: databaseName }));
    return (TableList || []).map((t) => ({
      name:           t.Name,
      databaseName:   t.DatabaseName,
      tableType:      t.TableType,
      createdBy:      t.CreatedBy,
      updateTime:     t.UpdateTime,
      columns:        (t.StorageDescriptor?.Columns || []).map((c) => ({ name: c.Name, type: c.Type })),
      location:       t.StorageDescriptor?.Location,
    }));
  },

  async getTable({ databaseName, tableName }) {
    const { Table } = await glueClient.send(new GetTableCommand({ DatabaseName: databaseName, Name: tableName }));
    return Table;
  },
};

module.exports = { AthenaService, GlueService };
