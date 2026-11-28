'use strict';

const mongoose = require('mongoose');
const env = require('./env');
const logger = require('../utils/logger');

mongoose.set('strictQuery', true);
// Indexes (including the mandatory unique facultyId+sessionId index) are built
// explicitly by model.init() at startup so a missing index is a startup failure.
mongoose.set('autoIndex', true);

let listenersAttached = false;

function attachListeners() {
  if (listenersAttached) return;
  listenersAttached = true;
  mongoose.connection.on('disconnected', () => logger.warn('MongoDB disconnected'));
  mongoose.connection.on('reconnected', () => logger.info('MongoDB reconnected'));
  mongoose.connection.on('error', (err) => logger.error('MongoDB error', { message: err.message }));
}

async function connectDb(uri = env.MONGODB_URI) {
  attachListeners();
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10000,
    maxPoolSize: 20,
  });
  logger.info(`MongoDB connected (db: ${mongoose.connection.name})`);
  return mongoose.connection;
}

async function disconnectDb() {
  await mongoose.disconnect();
}

/** 1 = connected. Used by the health endpoint. */
function dbState() {
  return mongoose.connection.readyState;
}

module.exports = { connectDb, disconnectDb, dbState };
