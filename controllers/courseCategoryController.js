
const CourseCategory = require("../models/courseCategory");
const Course = require("../models/course");

// ADD COURSE CATEGORY
exports.addCourseCategory = async (req, res) => {
  try {
    const { name, description, status } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Category name is required"
      });
    }

    const existingCategory = await CourseCategory.findOne({
      name: name.trim()
    });

    if (existingCategory) {
      return res.status(409).json({
        success: false,
        message: "Course category already exists"
      });
    }

    const category = await CourseCategory.create({
      name: name.trim(),
      description,
      status: status || "active"
    });

    return res.status(201).json({
      success: true,
      message: "Course category added successfully",
      data: category
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// GET ALL COURSE CATEGORIES
exports.getAllCourseCategories = async (req, res) => {
  try {
    const categories = await CourseCategory.find().sort({
      createdAt: -1
    });

    return res.status(200).json({
      success: true,
      total: categories.length,
      data: categories
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// GET SINGLE COURSE CATEGORY
exports.getCourseCategoryById = async (req, res) => {
  try {
    const category = await CourseCategory.findById(req.params.id);

    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Course category not found"
      });
    }

    return res.status(200).json({
      success: true,
      data: category
    });

  } catch (error) {
    return res.status(400).json({
      success: false,
      message: "Invalid category ID"
    });
  }
};


// UPDATE COURSE CATEGORY
exports.updateCourseCategory = async (req, res) => {
  try {
    const { name, description, status } = req.body;

    const category = await CourseCategory.findById(req.params.id);

    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Course category not found"
      });
    }

    // NAME UPDATE
    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          success: false,
          message: "Category name cannot be empty"
        });
      }

      const existingCategory = await CourseCategory.findOne({
        name: name.trim(),
        _id: { $ne: req.params.id }
      });

      if (existingCategory) {
        return res.status(409).json({
          success: false,
          message: "Course category already exists"
        });
      }

      category.name = name.trim();
    }

    // DESCRIPTION UPDATE
    if (description !== undefined) {
      category.description = description;
    }

    // STATUS UPDATE
    if (status !== undefined) {
      category.status = status;
    }

    await category.save();

    return res.status(200).json({
      success: true,
      message: "Course category updated successfully",
      data: category
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// DELETE COURSE CATEGORY
exports.deleteCourseCategory = async (req, res) => {
  try {
    const category = await CourseCategory.findById(req.params.id);

    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Course category not found"
      });
    }

    // CHECK IF CATEGORY IS USED BY ANY COURSE
    const courseExists = await Course.exists({
      category: req.params.id
    });

    if (courseExists) {
      return res.status(409).json({
        success: false,
        message: "This category is already assigned to a course. Please reassign or delete those courses first."
      });
    }

    await CourseCategory.findByIdAndDelete(req.params.id);

    return res.status(200).json({
      success: true,
      message: "Course category deleted successfully"
    });

  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }
};
