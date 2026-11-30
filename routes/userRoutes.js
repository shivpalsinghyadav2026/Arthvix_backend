const router = require('express').Router();
const c = require('../controllers/userController');
const auth = require('../middleware/auth');

router.use(auth, auth.requireRole('admin'));

router.get('/', c.getUsers);
router.route('/:id').get(c.getUser).put(c.updateUser).delete(c.deleteUser);

module.exports = router;