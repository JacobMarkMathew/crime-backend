const mongoose = require('mongoose');

const CrimeSchema = new mongoose.Schema({
  title: { type: String, required: true },
  description: { type: String, required: true },
  location: { type: String, required: true },
  datetime: { type: Date, required: true },
  photo: { type: String }, // stored file path
  status: { type: String, default: 'Pending' },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  lat: { type: Number },
  lng: { type: Number },
  category: { type: String, enum: ['accident','theft','drunk_driving','traffic_violation','other'], default: 'other' },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('Crime', CrimeSchema);
