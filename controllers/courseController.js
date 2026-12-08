
const fs = require("fs");
const path = require("path");

const Course = require("../models/course");
const CourseCategory = require("../models/courseCategory");

// REMOVE UPLOADED IMAGE
const removeFile = (imagePath) => {
  if (!imagePath) return;

  fs.unlink(path.join(__dirname, "..", imagePath), () => {});
};

// VALIDATE PACKAGE AMOUNT
const getPackageAmount = (value) => {
  if (value === undefined || value === "") return 0;

  const amount = Number(value);

  if (!Number.isFinite(amount) || amount < 0) {
    return null;
  }

  return amount;
};

// ADD COURSE
exports.addCourse = async (req, res) => {
  try {
    const { category, courseName, status, packageLevel } = req.body;

    if (!category || !courseName || !courseName.trim()) {
      if (req.file) removeFile(`/uploads/${req.file.filename}`);

      return res.status(400).json({
        success: false,
        message: "Category and course name are required"
      });
    }

    const amount = getPackageAmount(packageLevel);

    if (amount === null) {
      if (req.file) removeFile(`/uploads/${req.file.filename}`);

      return res.status(400).json({
        success: false,
        message: "Valid package amount is required"
      });
    }

    const categoryExists = await CourseCategory.findById(category);

    if (!categoryExists) {
      if (req.file) removeFile(`/uploads/${req.file.filename}`);

      return res.status(404).json({
        success: false,
        message: "Invalid course category"
      });
    }

    const course = await Course.create({
      category,
      courseName: courseName.trim(),
      banner: req.file ? `/uploads/${req.file.filename}` : "",
      status: status || "active",
      packageLevel: amount
    });

    return res.status(201).json({
      success: true,
      message: "Course added successfully",
      data: course
    });

  } catch (error) {
    if (req.file) removeFile(`/uploads/${req.file.filename}`);

    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// GET ALL COURSES
exports.getAllCourses = async (req, res) => {
  try {
    const courses = await Course.find()
      .populate("category", "name")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      total: courses.length,
      data: courses
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// GET SINGLE COURSE
exports.getCourseById = async (req, res) => {
  try {
    const course = await Course.findById(req.params.id)
      .populate("category", "name");

    if (!course) {
      return res.status(404).json({
        success: false,
        message: "Course not found"
      });
    }

    return res.status(200).json({
      success: true,
      data: course
    });

  } catch (error) {
    return res.status(400).json({
      success: false,
      message: "Invalid course ID"
    });
  }
};

// UPDATE COURSE
exports.updateCourse = async (req, res) => {
  try {
    const { category, courseName, status, packageLevel } = req.body;

    const course = await Course.findById(req.params.id);

    if (!course) {
      if (req.file) removeFile(`/uploads/${req.file.filename}`);

      return res.status(404).json({
        success: false,
        message: "Course not found"
      });
    }

    // CATEGORY UPDATE
    if (category !== undefined) {
      const categoryExists = await CourseCategory.findById(category);

      if (!categoryExists) {
        if (req.file) removeFile(`/uploads/${req.file.filename}`);

        return res.status(404).json({
          success: false,
          message: "Invalid course category"
        });
      }

      course.category = category;
    }

    // COURSE NAME UPDATE
    if (courseName !== undefined) {
      if (typeof courseName !== "string" || !courseName.trim()) {
        if (req.file) removeFile(`/uploads/${req.file.filename}`);

        return res.status(400).json({
          success: false,
          message: "Course name cannot be empty"
        });
      }

      course.courseName = courseName.trim();
    }

    // STATUS UPDATE
    if (status !== undefined) {
      course.status = status;
    }

    // PACKAGE AMOUNT UPDATE
    if (packageLevel !== undefined) {
      const amount = getPackageAmount(packageLevel);

      if (amount === null) {
        if (req.file) removeFile(`/uploads/${req.file.filename}`);

        return res.status(400).json({
          success: false,
          message: "Valid package amount is required"
        });
      }

      course.packageLevel = amount;
    }

    // IMAGE UPDATE
    if (req.file) {
      removeFile(course.banner);
      course.banner = `/uploads/${req.file.filename}`;
    }

    await course.save();
    await course.populate("category", "name");

    return res.status(200).json({
      success: true,
      message: "Course updated successfully",
      data: course
    });

  } catch (error) {
    if (req.file) removeFile(`/uploads/${req.file.filename}`);

    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// DELETE COURSE
exports.deleteCourse = async (req, res) => {
  try {
    const course = await Course.findById(req.params.id);

    if (!course) {
      return res.status(404).json({
        success: false,
        message: "Course not found"
      });
    }

    // DELETE IMAGE
    removeFile(course.banner);

    // DELETE COURSE
    await Course.findByIdAndDelete(req.params.id);

    return res.status(200).json({
      success: true,
      message: "Course deleted successfully"
    });

  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }
};
