'use strict';
const mongoose = require('mongoose');

const encryptedBlob = new mongoose.Schema(
  { v: Number, iv: String, tag: String, ct: String },
  { _id: false }
);

const facultySchema = new mongoose.Schema(
  {
    facultyId: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 32 },
    facultyName: { type: String, required: true, trim: true, maxlength: 120 },
    department: { type: String, required: true, trim: true, maxlength: 100 },

    // AES-256-GCM encrypted JSON { poses: [{ pose, embedding }] }. Never returned by any API.
    faceEmbedding: { type: encryptedBlob, default: null, select: false },

    registrationStatus: {
      type: String,
      enum: ['registered', 'pending_approval', 'approved', 'rejected', 'withdrawn'],
      default: 'registered',
      index: true,
    },

    consent: {
      givenAt: Date,
      policyVersion: String,
    },
    enrolledAt: Date,
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
    approvedAt: Date,
    rejectedAt: Date,
    rejectionReason: { type: String, maxlength: 300 },
    registrationDeviceId: { type: String, maxlength: 128 },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Faculty', facultySchema);
