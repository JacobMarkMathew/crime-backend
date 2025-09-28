const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const Crime = require('../models/Crime');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();

// Ensure uploads directory exists at a deterministic path
const uploadsDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Multer setup for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}${path.extname(file.originalname)}`);
  }
});
const upload = multer({ storage });

// POST: Register a new crime (authenticated user)
router.post('/', upload.single('photo'), async (req, res) => {
  try {
    const { title, description, location, datetime, lat, lng, category } = req.body;

    if (!title || !description || !location || !datetime) {
      return res.status(400).json({ message: 'All fields are required' });
    }

    const allowed = ['accident','theft','drunk_driving','traffic_violation','other'];
    const cat = allowed.includes(String(category || '').toLowerCase()) ? String(category).toLowerCase() : 'other';

    const newCrime = new Crime({
      title,
      description,
      location,
      datetime: new Date(datetime),
      photo: req.file ? `/uploads/${req.file.filename}` : undefined,
      user: req.user?.id,
      lat: lat !== undefined && lat !== null ? Number(lat) : undefined,
      lng: lng !== undefined && lng !== null ? Number(lng) : undefined,
      category: cat,
    });

    const savedCrime = await newCrime.save();
    return res.status(201).json({ message: 'Crime registered successfully', crime: savedCrime });
  } catch (error) {
    console.error('Error saving crime:', error);
    return res.status(500).json({ message: 'Failed to register crime', error: error.message });
  }
});

// GET: Fetch crimes (users see their own; admins see all)
router.get('/', async (req, res) => {
  try {
    const filter = req.user?.role === 'admin' ? {} : { user: req.user?.id };
    const crimes = await Crime.find(filter).populate('user', 'name email').sort({ createdAt: -1 });
    return res.status(200).json(crimes);
  } catch (error) {
    return res.status(500).json({ message: 'Error fetching crimes', error: error.message });
  }
});

// GET: Fetch a single crime by ID (users can only access their own)
router.get('/:id', async (req, res) => {
  try {
    const crime = await Crime.findById(req.params.id);
    if (!crime) return res.status(404).json({ message: 'Crime not found' });
    if (req.user?.role !== 'admin' && String(crime.user) !== String(req.user?.id)) {
      return res.status(403).json({ message: 'Forbidden' });
    }
    return res.status(200).json(crime);
  } catch (error) {
    return res.status(500).json({ message: 'Error fetching crime', error: error.message });
  }
});

// PATCH: Update status (admin only)
router.patch('/:id', requireAdmin, async (req, res) => {
  try {
    const { status } = req.body;
    const crime = await Crime.findByIdAndUpdate(
      req.params.id,
      { status },
      { new: true }
    );
    if (!crime) return res.status(404).json({ message: 'Crime not found' });
    return res.status(200).json({ message: 'Status updated', crime });
  } catch (error) {
    return res.status(500).json({ message: 'Error updating status', error: error.message });
  }
});

module.exports = router;
