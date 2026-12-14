const router = require('express').Router();
const ctrl = require('../controllers/facturacion.controller');
const { requireAuth, requirePermiso } = require('../middleware/auth');

// Escopeado por usuario (no por empresa_id ni requireSuperAdmin): cada
// quien ve y administra solo sus propias lineas/facturas (ver migracion
// 085). El acceso a la pantalla se controla con el permiso de menu
// normal 'facturacion', como cualquier otro modulo.
router.use(requireAuth);

router.get('/lineas', requirePermiso('facturacion', 'ver'), ctrl.listarLineas);
router.post('/lineas', requirePermiso('facturacion', 'crear'), ctrl.crearLinea);
router.put('/lineas/:id', requirePermiso('facturacion', 'editar'), ctrl.actualizarLinea);
router.get('/historial', requirePermiso('facturacion', 'ver'), ctrl.historial);
router.get('/ajustes', requirePermiso('facturacion', 'ver'), ctrl.obtenerAjustes);
router.put('/ajustes', requirePermiso('facturacion', 'editar'), ctrl.actualizarAjustes);
router.post('/generar', requirePermiso('facturacion', 'crear'), ctrl.generar);
router.post('/facturas/:id/enviar-pdf', requirePermiso('facturacion', 'ver'), ctrl.enviarFacturaPorCorreo);

module.exports = router;
