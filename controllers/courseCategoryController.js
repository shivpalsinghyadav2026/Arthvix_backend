
const CourseCategory = require("../models/courseCategory");

// ADD COURSE CATEGORY
exports.addCourseCategory = async (req, res) => {
  try {
    const { name, description, status } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({
        message: "Category name is required"
      });
    }

    const existingCategory = await CourseCategory.findOne({
      name: name.trim()
    });

    if (existingCategory) {
      return res.status(409).json({
        message: "Course category already exists"
      });
    }

    const category = await CourseCategory.create({
      name: name.trim(),
      description,
      status
    });

    return res.status(201).json({
      message: "Course category added successfully",
      category
    });

  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        message: "Course category already exists"
      });
    }

    return res.status(500).json({
      message: error.message
    });
  }
};
