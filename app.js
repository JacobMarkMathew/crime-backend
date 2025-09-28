const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { auth, requireAdmin, JWT_SECRET } = require('./middleware/auth');

// Models
const User = require('./models/User');
const Crime = require('./models/Crime');

// Routes
const crimeRoutes = require('./routes/crimeRoutes');

const app = express();

// Middleware
app.use(express.json());
app.use(cors());

// Serve uploads statically
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));

// MongoDB connection
mongoose
  .connect(
    'mongodb+srv://userjacob:jacob52@cluster0.w92biv9.mongodb.net/crime_portal?retryWrites=true&w=majority',
    { useNewUrlParser: true, useUnifiedTopology: true }
  )
  .then(async () => {
    console.log('✅ MongoDB Connected');
    // Seed default admin if not exists (per request)
    try {
      const email = 'mvd@gmail.com';
      const exists = await User.findOne({ email });
      if (!exists) {
        const hashed = await bcrypt.hash('admin', 10);
        await User.create({ name: 'Administrator', email, password: hashed, role: 'admin' });
        console.log('👑 Default admin user created:', email);
      } else {
        console.log('👑 Default admin already exists');
      }
    } catch (seedErr) {
      console.error('⚠️ Failed to seed default admin:', seedErr.message);
    }
  })
  .catch((err) => console.error('❌ MongoDB connection error:', err));

// Signup endpoint
app.post('/signup', async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ message: 'All fields are required' });
    }

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ message: 'Email already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    // Force role to user on signup. Admin is seeded separately.
    const newUser = new User({ name, email, password: hashedPassword, role: 'user' });
    await newUser.save();

    return res.status(201).json({ message: 'User registered successfully' });
  } catch (err) {
    console.error('❌ Signup error:', err);
    return res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// Login endpoint – authenticate existing user
app.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    const ok = await bcrypt.compare(password, user.password);
    if (!ok) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    // Issue JWT including role
    const token = jwt.sign({ id: user._id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '2h' });

    return res.status(200).json({
      message: 'Login successful',
      token,
      user: { id: user._id, name: user.name, email: user.email, role: user.role }
    });
  } catch (err) {
    console.error('❌ Login error:', err);
    return res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// Crime routes (complaints)
app.use('/api/crimes', auth(true), crimeRoutes);

// Heatmap aggregation endpoint – returns [{ lat, lng, count }]
app.get('/api/complaints/heatmap', auth(true), async (req, res) => {
  try {
    // Kerala bounds filter
    const minLat = 8.18, maxLat = 12.85, minLng = 74.85, maxLng = 77.59;
    const allowed = ['accident','theft','drunk_driving','traffic_violation','other'];
    const qcat = String(req.query.category || '').toLowerCase();
    const catFilter = allowed.includes(qcat) ? { category: qcat } : {};

    // Precision: number of decimal places (1..5). Default 3 (~100m)
    let precision = parseInt(req.query.precision, 10);
    if (Number.isNaN(precision)) precision = 3;
    precision = Math.max(1, Math.min(5, precision));
    const factor = Math.pow(10, precision);

    const groupBy = String(req.query.groupBy || 'coordinates').toLowerCase();

    let pipeline;
    if (groupBy === 'location') {
      // Group by normalized location string; use avg(lat/lng) for a single marker per location
      pipeline = [
        { $match: { lat: { $type: 'number' }, lng: { $type: 'number' },
                    lat: { $gte: minLat, $lte: maxLat },
                    lng: { $gte: minLng, $lte: maxLng },
                    location: { $type: 'string', $ne: '' },
                    ...catFilter } },
        { $project: {
            // Normalize: lowercase, remove punctuation, compress spaces
            loc: {
              $let: {
                vars: {
                  lower: { $toLower: { $trim: { input: { $ifNull: [ '$location', '' ] } } } },
                },
                in: {
                  $regexReplace: {
                    input: {
                      $replaceAll: {
                        input: {
                          $replaceAll: {
                            input: {
                              $replaceAll: {
                                input: {
                                  $replaceAll: {
                                    input: {
                                      $replaceAll: {
                                        input: {
                                          $replaceAll: {
                                            input: "$$lower",
                                            find: ",",
                                            replacement: " "
                                          }
                                        },
                                        find: ".",
                                        replacement: " "
                                      }
                                    },
                                    find: "-",
                                    replacement: " "
                                  }
                                },
                                find: "#",
                                replacement: " "
                              }
                            },
                            find: "/",
                            replacement: " "
                          }
                        },
                        find: "(",
                        replacement: " "
                      }
                    },
                    regex: "\\s+",
                    replacement: " "
                  }
                }
              }
            },
            lat: 1, lng: 1, user: 1
          }
        },
        { $group: { _id: '$loc', count: { $sum: 1 }, users: { $addToSet: '$user' }, lat: { $avg: '$lat' }, lng: { $avg: '$lng' } } },
        { $project: { _id: 0, lat: '$lat', lng: '$lng', count: 1, users: 1 } },
        { $sort: { count: -1 } }
      ];
    } else {
      // Default: group by rounded coordinates (precision)
      pipeline = [
        { $match: { lat: { $type: 'number' }, lng: { $type: 'number' },
                    lat: { $gte: minLat, $lte: maxLat },
                    lng: { $gte: minLng, $lte: maxLng },
                    ...catFilter } },
        { $project: {
            latRound: { $divide: [ { $trunc: { $multiply: ['$lat', factor] } }, factor ] },
            lngRound: { $divide: [ { $trunc: { $multiply: ['$lng', factor] } }, factor ] },
            user: 1
          }
        },
        { $group: { _id: { lat: '$latRound', lng: '$lngRound' }, count: { $sum: 1 }, users: { $addToSet: '$user' } } },
        { $project: { _id: 0, lat: '$_id.lat', lng: '$_id.lng', count: 1, users: 1 } },
        { $sort: { count: -1 } }
      ];
    }

    const buckets = await Crime.aggregate(pipeline);
    const me = new mongoose.Types.ObjectId(req.user.id);
    const response = buckets.map(b => ({
      lat: b.lat,
      lng: b.lng,
      count: b.count,
      hasUser: Array.isArray(b.users) ? b.users.some(u => String(u) === String(me)) : false
    }));
    return res.status(200).json(response);
  } catch (err) {
    console.error('❌ Heatmap aggregation error:', err);
    return res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// Health check
app.get('/', (req, res) => res.send('🚀 Server is running successfully'));

// Start server
const PORT = process.env.PORT || 3030;
app.listen(PORT, () =>
  console.log(`🚀 Server running at: http://localhost:${PORT}`)
);
