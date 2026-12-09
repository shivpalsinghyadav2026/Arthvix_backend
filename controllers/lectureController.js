
const Lecture = require("../models/lecture");
const Course = require("../models/course");

// CHECK COURSE AND URL
const validateLecture = async (course, lectureUrl) => {
  const courseExists = await Course.findById(course);

  if (!courseExists) {
    return "Invalid course ID";
  }

  if (lectureUrl !== undefined) {
    try {
      const parsedUrl = new URL(lectureUrl);

      if (!["http:", "https:"].includes(parsedUrl.protocol)) {
        return "Valid HTTP or HTTPS lecture URL is required";
      }
    } catch {
      return "Invalid lecture URL";
    }
  }

  return null;
};

// ADD LECTURE
exports.addLecture = async (req, res) => {
  try {
    const { course, lectureTitle, lectureUrl } = req.body;

    if (!course || !lectureTitle || !lectureTitle.trim() || !lectureUrl) {
      return res.status(400).json({
        success: false,
        message: "Course, lecture title and lecture URL are required"
      });
    }

    const validationError = await validateLecture(course, lectureUrl);

    if (validationError) {
      return res.status(400).json({
        success: false,
        message: validationError
      });
    }

    const lecture = await Lecture.create({
      course,
      lectureTitle: lectureTitle.trim(),
      lectureUrl: lectureUrl.trim()
    });

    await lecture.populate("course", "courseName");

    return res.status(201).json({
      success: true,
      message: "Lecture added successfully",
      data: lecture
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// GET ALL LECTURES
exports.getAllLectures = async (req, res) => {
  try {
    const lectures = await Lecture.find()
      .populate("course", "courseName")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      total: lectures.length,
      data: lectures
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// GET LECTURES BY COURSE
exports.getLecturesByCourse = async (req, res) => {
  try {
    const { courseId } = req.params;

    const courseExists = await Course.findById(courseId);

    if (!courseExists) {
      return res.status(404).json({
        success: false,
        message: "Course not found"
      });
    }

    const lectures = await Lecture.find({ course: courseId })
      .populate("course", "courseName")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      total: lectures.length,
      data: lectures
    });

  } catch (error) {
    return res.status(400).json({
      success: false,
      message: "Invalid course ID"
    });
  }
};


// GET SINGLE LECTURE
exports.getLectureById = async (req, res) => {
  try {
    const lecture = await Lecture.findById(req.params.id)
      .populate("course", "courseName");

    if (!lecture) {
      return res.status(404).json({
        success: false,
        message: "Lecture not found"
      });
    }

    return res.status(200).json({
      success: true,
      data: lecture
    });

  } catch (error) {
    return res.status(400).json({
      success: false,
      message: "Invalid lecture ID"
    });
  }
};


// UPDATE LECTURE
exports.updateLecture = async (req, res) => {
  try {
    const { course, lectureTitle, lectureUrl } = req.body;

    const lecture = await Lecture.findById(req.params.id);

    if (!lecture) {
      return res.status(404).json({
        success: false,
        message: "Lecture not found"
      });
    }

    // COURSE UPDATE
    if (course !== undefined) {
      const courseExists = await Course.findById(course);

      if (!courseExists) {
        return res.status(404).json({
          success: false,
          message: "Invalid course ID"
        });
      }

      lecture.course = course;
    }

    // TITLE UPDATE
    if (lectureTitle !== undefined) {
      if (typeof lectureTitle !== "string" || !lectureTitle.trim()) {
        return res.status(400).json({
          success: false,
          message: "Lecture title cannot be empty"
        });
      }

      lecture.lectureTitle = lectureTitle.trim();
    }

    // URL UPDATE
    if (lectureUrl !== undefined) {
      if (typeof lectureUrl !== "string" || !lectureUrl.trim()) {
        return res.status(400).json({
          success: false,
          message: "Lecture URL cannot be empty"
        });
      }

      const validationError = await validateLecture(
        lecture.course,
        lectureUrl
      );

      if (validationError) {
        return res.status(400).json({
          success: false,
          message: validationError
        });
      }

      lecture.lectureUrl = lectureUrl.trim();
    }

    await lecture.save();
    await lecture.populate("course", "courseName");

    return res.status(200).json({
      success: true,
      message: "Lecture updated successfully",
      data: lecture
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// DELETE LECTURE
exports.deleteLecture = async (req, res) => {
  try {
    const lecture = await Lecture.findById(req.params.id);

    if (!lecture) {
      return res.status(404).json({
        success: false,
        message: "Lecture not found"
      });
    }

    await Lecture.findByIdAndDelete(req.params.id);

    return res.status(200).json({
      success: true,
      message: "Lecture deleted successfully"
    });

  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }
};
