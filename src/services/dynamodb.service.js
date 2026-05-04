'use strict';

const {
  CreateTableCommand, DeleteTableCommand, DescribeTableCommand,
} = require('@aws-sdk/client-dynamodb');
const {
  GetCommand, PutCommand, UpdateCommand, DeleteCommand,
  QueryCommand, ScanCommand, BatchGetCommand, BatchWriteCommand,
  TransactWriteCommand,
} = require('@aws-sdk/lib-dynamodb');
const { dynamoDoc, dynamoRaw } = require('../config/aws');
const config                   = require('../config/env');
const logger                   = require('../utils/logger');

/**
 * DynamoDB Service
 * Patterns: CRUD, conditional writes, GSI queries, cursor pagination,
 *           batch ops, transactions, update expressions
 */
const DynamoService = {

  // ── Get single item by primary key ────────────────────────────────────────
  async get({ table, key }) {
    const { Item } = await dynamoDoc.send(new GetCommand({ TableName: table, Key: key }));
    return Item || null;
  },

  // ── Put item (full replace) ──────────────────────────────────────────────
  async put({ table, item, conditionExpression }) {
    await dynamoDoc.send(new PutCommand({
      TableName: table,
      Item:      item,
      ...(conditionExpression && { ConditionExpression: conditionExpression }),
    }));
    return item;
  },

  // ── Conditional create (fail if already exists) ───────────────────────────
  async create({ table, item, pkField = 'id' }) {
    try {
      await dynamoDoc.send(new PutCommand({
        TableName:           table,
        Item:                item,
        ConditionExpression: `attribute_not_exists(${pkField})`,
      }));
      return item;
    } catch (err) {
      if (err.name === 'ConditionalCheckFailedException') {
        const e = new Error('Item already exists');
        e.code  = 'DUPLICATE';
        throw e;
      }
      throw err;
    }
  },

  /**
   * Partial update using SET expressions.
   * Automatically builds ExpressionAttributeNames to avoid reserved-word conflicts.
   *
   * @param {{ table, key, fields, conditionExpression }} opts
   */
  async update({ table, key, fields, conditionExpression }) {
    const names  = {};
    const values = { ':updatedAt': new Date().toISOString() };
    const parts  = ['#updatedAt = :updatedAt'];

    names['#updatedAt'] = 'updatedAt';

    for (const [k, v] of Object.entries(fields)) {
      if (v === undefined) continue;
      names[`#${k}`]   = k;
      values[`:${k}`]  = v;
      parts.push(`#${k} = :${k}`);
    }

    const { Attributes } = await dynamoDoc.send(new UpdateCommand({
      TableName:                 table,
      Key:                       key,
      UpdateExpression:          `SET ${parts.join(', ')}`,
      ExpressionAttributeNames:  names,
      ExpressionAttributeValues: values,
      ConditionExpression:       conditionExpression || 'attribute_exists(id)',
      ReturnValues:              'ALL_NEW',
    }));
    return Attributes || null;
  },

  // ── Delete item ───────────────────────────────────────────────────────────
  async delete({ table, key }) {
    const { Attributes } = await dynamoDoc.send(new DeleteCommand({
      TableName:           table,
      Key:                 key,
      ConditionExpression: 'attribute_exists(id)',
      ReturnValues:        'ALL_OLD',
    }));
    return !!Attributes;
  },

  // ── Query (base table or GSI) ─────────────────────────────────────────────
  async query({
    table,
    indexName,
    keyCondition,
    filterExpression,
    expressionNames  = {},
    expressionValues = {},
    limit            = 20,
    cursor,
    scanForward      = false,
  }) {
    const { Items, LastEvaluatedKey } = await dynamoDoc.send(new QueryCommand({
      TableName:                 table,
      IndexName:                 indexName,
      KeyConditionExpression:    keyCondition,
      FilterExpression:          filterExpression,
      ExpressionAttributeNames:  Object.keys(expressionNames).length  ? expressionNames  : undefined,
      ExpressionAttributeValues: expressionValues,
      Limit:                     limit,
      ScanIndexForward:          scanForward,
      ExclusiveStartKey:         cursor,
    }));
    return { items: Items || [], lastKey: LastEvaluatedKey || null };
  },

  // ── Scan (admin/analytics — avoid in hot paths) ───────────────────────────
  async scan({ table, filterExpression, expressionNames, expressionValues, limit = 100, cursor }) {
    const { Items, LastEvaluatedKey } = await dynamoDoc.send(new ScanCommand({
      TableName:                 table,
      FilterExpression:          filterExpression,
      ExpressionAttributeNames:  expressionNames,
      ExpressionAttributeValues: expressionValues,
      Limit:                     limit,
      ExclusiveStartKey:         cursor,
    }));
    return { items: Items || [], lastKey: LastEvaluatedKey || null };
  },

  // ── Batch get (up to 100 items) ───────────────────────────────────────────
  async batchGet({ table, keys }) {
    const response = await dynamoDoc.send(new BatchGetCommand({
      RequestItems: { [table]: { Keys: keys } },
    }));
    return response.Responses?.[table] || [];
  },

  // ── Batch write (put/delete up to 25 items per call) ─────────────────────
  async batchWrite({ table, puts = [], deletes = [] }) {
    const requests = [
      ...puts.map((Item)    => ({ PutRequest:    { Item } })),
      ...deletes.map((Key)  => ({ DeleteRequest: { Key  } })),
    ];

    const chunks = [];
    for (let i = 0; i < requests.length; i += 25) chunks.push(requests.slice(i, i + 25));

    for (const chunk of chunks) {
      await dynamoDoc.send(new BatchWriteCommand({
        RequestItems: { [table]: chunk },
      }));
    }
    logger.debug('DynamoDB batch write complete', { table, puts: puts.length, deletes: deletes.length });
  },

  /**
   * Transaction — ACID across multiple operations and tables.
   * @param {Array<{Put|Update|Delete|ConditionCheck}>} items
   */
  async transactWrite(items) {
    await dynamoDoc.send(new TransactWriteCommand({ TransactItems: items }));
    logger.debug('DynamoDB transaction committed', { operations: items.length });
  },

  // ── Encode / decode cursor ────────────────────────────────────────────────
  encodeCursor: (key) => key ? Buffer.from(JSON.stringify(key)).toString('base64url') : null,
  decodeCursor: (cur) => {
    if (!cur) return undefined;
    try { return JSON.parse(Buffer.from(cur, 'base64url').toString()); } catch { return undefined; }
  },

  // ── Admin: describe table ─────────────────────────────────────────────────
  async describeTable(tableName) {
    const { Table } = await dynamoRaw.send(new DescribeTableCommand({ TableName: tableName }));
    return Table;
  },
};

module.exports = DynamoService;
