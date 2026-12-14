const router = require('express').Router();

router.use('/auth', require('./auth.routes'));
router.use('/empresas', require('./empresas.routes'));
router.use('/usuarios', require('./usuarios.routes'));
router.use('/clientes', require('./clientes.routes'));
router.use('/tipos-servicio', require('./tiposServicio.routes'));
router.use('/contratos', require('./contratos.routes'));
router.use('/horas', require('./registroHoras.routes'));
router.use('/politica-password', require('./politicaPassword.routes'));
router.use('/auditoria', require('./auditoria.routes'));
router.use('/categorias', require('./categorias.routes'));
router.use('/productos', require('./productos.routes'));
router.use('/procesadores', require('./procesadores.routes'));
router.use('/equipos-asignados', require('./equiposAsignados.routes'));
router.use('/roles', require('./roles.routes'));
router.use('/menus', require('./menus.routes'));
router.use('/permisos', require('./permisos.routes'));
router.use('/rol-menu-permisos', require('./rolMenuPermisos.routes'));
router.use('/proveedores', require('./proveedores.routes'));
router.use('/sectores-proveedores', require('./sectoresProveedores.routes'));
router.use('/estados-servicios-proveedores', require('./estadosServiciosProveedores.routes'));
router.use('/servicios-proveedores', require('./serviciosProveedores.routes'));
router.use('/checklists', require('./checklists.routes'));
router.use('/carritos', require('./carritos.routes'));
router.use('/logs', require('./logs.routes'));
router.use('/facturacion', require('./facturacion.routes'));
router.use('/', require('./navegacion.routes'));



module.exports = router;
