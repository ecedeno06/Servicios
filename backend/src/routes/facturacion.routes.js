const router = require('express').Router();
const ctrl = require('../controllers/facturacion.controller');
const { requireAuth, requireSuperAdmin } = require('../middleware/auth');

// Modulo global (sin empresa_id): solo super-admin, igual que empresas.routes.js.
router.use(requireAuth, requireSuperAdmin);

router.get('/lineas', ctrl.listarLineas);
router.get('/historial', ctrl.historial);
router.get('/ajustes', ctrl.obtenerAjustes);
router.put('/ajustes', ctrl.actualizarAjustes);
router.post('/generar', ctrl.generar);

module.exports = router;
