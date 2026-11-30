const fs = require('fs');
const path = require('path');
const Slider = require('../models/slider');

// Remove an uploaded image file.
const removeFile = (imagePath) => {
  if (!imagePath) return;
  fs.unlink(path.join(__dirname, '..', imagePath), () => {});
};

// GET /api/sliders (optionally filter by status)
exports.getSliders = async (req, res) => {
  try {
    const filter = req.query.status ? { status: req.query.status } : {};
    const sliders = await Slider.find(filter).sort({ createdAt: -1 });
    res.json(sliders);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// GET /api/sliders/:id
exports.getSlider = async (req, res) => {
  try {
    const slider = await Slider.findById(req.params.id);
    if (!slider) return res.status(404).json({ message: 'Slider not found.' });
    res.json(slider);
  } catch (err) {
    res.status(400).json({ message: 'Invalid id' });
  }
};

// POST /api/sliders
exports.createSlider = async (req, res) => {
  try {
    const { title, subtitle, status } = req.body;

    if (!title) {
      if (req.file) removeFile(`/uploads/${req.file.filename}`);
      return res.status(400).json({ message: 'A title is required.' });
    }
    if (!req.file) {
      return res.status(400).json({ message: 'Select an image.' });
    }

    const slider = await Slider.create({
      title,
      subtitle,
      status,
      image: `/uploads/${req.file.filename}`,
    });

    res.status(201).json(slider);
  } catch (err) {
    if (req.file) removeFile(`/uploads/${req.file.filename}`);
    res.status(400).json({ message: err.message });
  }
};

// PUT /api/sliders/:id (image is optional)
exports.updateSlider = async (req, res) => {
  try {
    const slider = await Slider.findById(req.params.id);
    if (!slider) {
      if (req.file) removeFile(`/uploads/${req.file.filename}`);
      return res.status(404).json({ message: 'Slider not found.' });
    }

    const { title, subtitle, status } = req.body;
    if (title !== undefined) slider.title = title;
    if (subtitle !== undefined) slider.subtitle = subtitle;
    if (status !== undefined) slider.status = status;

    if (req.file) {
      removeFile(slider.image);
      slider.image = `/uploads/${req.file.filename}`;
    }

    await slider.save();
    res.json(slider);
  } catch (err) {
    if (req.file) removeFile(`/uploads/${req.file.filename}`);
    res.status(400).json({ message: err.message });
  }
};

// DELETE /api/sliders/:id
exports.deleteSlider = async (req, res) => {
  try {
    const slider = await Slider.findByIdAndDelete(req.params.id);
    if (!slider) return res.status(404).json({ message: 'Slider not found.' });

    removeFile(slider.image);
    res.json({ message: 'Slider deleted successfully.' });
  } catch (err) {
    res.status(400).json({ message: 'Invalid id' });
  }
};