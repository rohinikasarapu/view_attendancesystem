'use strict';
const mongoose = require('mongoose');

const classroomSchema = new mongoose.Schema(
  {
    classroomId: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 32 },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    department: { type: String, required: true, trim: true, maxlength: 100, index: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Classroom', classroomSchema);
