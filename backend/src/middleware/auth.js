'use strict';

const jwt = require('jsonwebtoken');
const env = require('../config/env');
const AppError = require('../utils/AppError');
const Admin = require('../models/Admin');
const asyncHandler = require('../utils/asyncHandler');
const { verifyTicket } = require('../utils/tickets');

function signAdminToken(admin) {
  return jwt.sign({ sub: String(admin._id), role: admin.role, typ: 'admin' }, env.JWT_SECRET, {
    expiresIn: env.ADMIN_JWT_EXPIRES_IN,
    algorithm: 'HS256',
  });
}

async function resolveAdmin(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  let payload;
  try {
    payload = jwt.verify(header.slice(7), env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch (e) {
    throw AppError.unauthorized(
      e.name === 'TokenExpiredError' ? 'Session expired. Please sign in again.' : 'Invalid token.',
      e.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID'
    );
  }
  if (payload.typ !== 'admin') throw AppError.unauthorized('Invalid token.', 'TOKEN_INVALID');
  const admin = await Admin.findById(payload.sub);
  if (!admin || !admin.active) throw AppError.unauthorized('Account disabled.', 'ACCOUNT_DISABLED');
  return admin;
}

/** Require a valid administrator JWT. Sets req.admin. */
const requireAdmin = asyncHandler(async (req, res, next) => {
  const admin = await resolveAdmin(req);
  if (!admin) throw AppError.unauthorized();
  req.admin = admin;
  next();
});

const requireSuperAdmin = (req, res, next) => {
  if (!req.admin || req.admin.role !== 'superadmin') return next(AppError.forbidden('Super-admin only.'));
  return next();
};

/**
 * Faculty have no passwords. A faculty member proves who they are with a server-signed
 * identity ticket obtained by face match, sent in X-Identity-Ticket. An admin JWT also works.
 */
const requireFacultyOrAdmin = asyncHandler(async (req, res, next) => {
  const admin = await resolveAdmin(req);
  if (admin) {
    req.admin = admin;
    return next();
  }
  const ticket = req.headers['x-identity-ticket'];
  if (!ticket) throw AppError.unauthorized();
  const payload = verifyTicket(ticket, 'identity');
  req.facultyId = payload.fid;
  return next();
});

module.exports = { signAdminToken, requireAdmin, requireSuperAdmin, requireFacultyOrAdmin };
