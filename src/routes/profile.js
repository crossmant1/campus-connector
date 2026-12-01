const express = require('express');
const { body, param } = require('express-validator');
const profileController = require('../controllers/profileController');
const { authenticateToken } = require('../middleware/auth');
const validate = require('../middleware/validator');

const router = express.Router();

const availabilityBlockValidator = body('weeklyAvailability').isArray({ min: 1 })
  .withMessage('At least one weekly availability block is required')
  .bail()
  .custom((blocks) => blocks.every((block) => (
    block &&
    Number.isInteger(block.dayOfWeek) && block.dayOfWeek >= 0 && block.dayOfWeek <= 6 &&
    typeof block.startTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(block.startTime) &&
    typeof block.endTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(block.endTime) &&
    block.startTime < block.endTime
  )))
  .withMessage('Availability blocks must have a valid weekday and an end time after the start time');

router.get('/courses', authenticateToken, profileController.getCourses);

router.get('/:userId', authenticateToken, profileController.getProfile);

router.put(
  '/',
  authenticateToken,
  [
    body('name').optional().trim(),
    body('bio').optional().trim(),
    body('university').optional().trim(),
    body('department').optional().trim(),
    body('linkedin_url').optional().isURL(),
    body('github_url').optional().isURL(),
    body('graduation_year').optional().isInt({ min: 2000, max: 2050 }),
    body('courseIds').isArray({ min: 1 }).withMessage('At least one course is required'),
    body('courseIds.*').isUUID().withMessage('Each course must be a valid course ID'),
    availabilityBlockValidator,
    validate,
  ],
  profileController.updateProfile
);

router.post(
  '/skills',
  authenticateToken,
  [
    body('skillName').trim().notEmpty(),
    body('proficiencyLevel').isIn(['beginner', 'intermediate', 'advanced', 'expert']),
    validate,
  ],
  profileController.addSkill
);

router.delete('/skills/:skillId', authenticateToken, profileController.removeSkill);

router.post(
  '/courses',
  authenticateToken,
  [
    body('courseId').isUUID(),
    body('semester').optional().trim().isLength({ max: 50 }),
    body('year').optional().isInt({ min: 2000, max: 2100 }),
    validate,
  ],
  profileController.addCourse
);

router.post(
  '/interests',
  authenticateToken,
  [body('interestName').trim().notEmpty(), validate],
  profileController.addInterest
);

module.exports = router;
