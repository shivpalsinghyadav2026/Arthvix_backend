require('dotenv').config();
const express = require('express');
const cors = require('cors');
const connectDB = require('./config/db');
const path = require('path');

const app = express();

app.use(cors());
app.use(express.json());



app.get('/', (req, res) => {
  res.json({ message: 'API is running' });
});

// Routes
app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/users', require('./routes/userRoutes'));
app.use("/api/packages", require("./routes/packageRoutes"));
app.use("/api/members", require("./routes/memberRoutes"));
app.use("/api/course-categories", require("./routes/courseCategoryRoutes"));
app.use("/api/courses", require("./routes/courseRoutes"));
// Serve uploaded images.
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use("/api/lectures", require("./routes/lectureRoutes"));
app.use('/api/sliders', require('./routes/sliderRoutes'));

const PORT = process.env.PORT || 5000;

connectDB().then(() => {
  app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
});