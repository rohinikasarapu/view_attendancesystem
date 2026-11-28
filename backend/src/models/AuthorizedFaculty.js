'use strict';
const mongoose = require('mongoose');

/**
 * The institution's list of people allowed to register. Registration is only
 * accepted when facultyId, name and department match an entry here, and (by
 * default) when the one-time registration code handed to the person is supplied.
 */
const authorizedFacultySchema = new mongoose.Schema(
  {
    facultyId: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 32 },
    facultyName: { type: String, required: true, trim: true, maxlength: 120 },
    department: { type: String, required: true, trim: true, maxlength: 100 },
    registrationCodeHash: { type: String, default: null },
    registrationCodeUsedAt: { type: Date, default: null },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('AuthorizedFaculty', authorizedFacultySchema);
