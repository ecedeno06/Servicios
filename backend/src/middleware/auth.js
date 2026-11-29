const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');
const { tienePermiso } = require('../utils/permisos');

// Rutas que siguen accesibles aunque el token traiga debe_cambiar_password
// -- sin esto el usuario quedaria atrapado sin poder ni cambiar su propia
// contrasena ni cerrar sesion. /api/menu y /api/mis-permisos tambien tienen
// que quedar exentas: authGuard (frontend) las pide ANTES de dejar entrar a
// cualquier ruta del shell (incluida la pantalla que fuerza el cambio de
// contrasena, ver LayoutComponent.cambioPasswordObligatorio) -- si se
// bloquean aca, el guard nunca deja pasar y el usuario se queda atascado en
// el login sin ver siquiera el formulario de cambio de contrasena.
const RUTAS_EXENTAS_CAMBIO_PASSWORD = ['/api/auth/password', '/api/auth/me', '/api/menu', '/api/mis-permisos'];

async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ mensaje: 'Token no proporcionado' });
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.usuario = payload; // { id, nombre, email, rol, empresa_id, cliente_id, es_super_admin, debe_cambiar_password } o { id, nombre, email, parcial: true }
    req.token = token;

    // Un token parcial (login pendiente de seleccionar empresa) todavia no
    // tiene fila en sesiones -- se crea recien cuando el login se completa
    // (ver seleccionarEmpresa). Para el resto, valida en BD ademas de la
    // firma del JWT: esto es lo que permite que "cerrar sesion" o
    // "bloquear usuario" desde Auditoria tengan efecto de inmediato, en
    // vez de esperar a que el JWT expire solo.
    if (!payload.parcial) {
      const { rows } = await pool.query('select activo, ultima_actividad from sesiones where token = $1', [token]);
      const sesion = rows[0];
      if (!sesion || !sesion.activo) {
        return res.status(401).json({ mensaje: 'La sesion fue cerrada. Vuelve a iniciar sesion.' });
      }

      // El temporizador de inactividad es del cliente (JS en el
      // navegador) -- si se cierra la pestana, se pierde la red o la
      // maquina se suspende antes de que ese JS pueda avisarle al
      // backend, la fila se quedaba "activo = true" para siempre (ver
      // migracion 020). Esto la cierra de verdad la proxima vez que se
      // intente usar ese token, usando el mismo limite configurable que
      // usa el cliente.
      const inactivityLimitMs = (Number(process.env.SESSION_INACTIVITY_LIMIT_MINUTES) || 15) * 60 * 1000;
      if (Date.now() - new Date(sesion.ultima_actividad).getTime() > inactivityLimitMs) {
        await pool.query(
          `update sesiones set activo = false, razon_salida = 'inactividad',
             duracion_segundos = extract(epoch from (ultima_actividad - creado_en))::integer
           where token = $1`,
          [token]
        );
        return res.status(401).json({ mensaje: 'La sesion se cerro por inactividad. Vuelve a iniciar sesion.' });
      }

      // Best-effort, no bloquea la respuesta si falla.
      pool.query('update sesiones set ultima_actividad = now() where token = $1', [token]).catch(() => {});
    }

    if (payload.debe_cambiar_password) {
      const ruta = (req.originalUrl || '').split('?')[0];
      if (!RUTAS_EXENTAS_CAMBIO_PASSWORD.includes(ruta)) {
        return res.status(403).json({ mensaje: 'Debes cambiar tu contrasena antes de continuar', requiereCambioPassword: true });
      }
    }

    next();
  } catch (err) {
    // Best-effort: si el JWT expiro solo (nadie hizo logout), deja la
    // fila de sesion marcada para que Auditoria no la muestre para
    // siempre como "en curso". No bloquea la respuesta 401 si esto falla.
    if (err.name === 'TokenExpiredError' && token) {
      pool.query(
        `update sesiones set activo = false, razon_salida = 'expiracion_automatica',
           duracion_segundos = extract(epoch from (now() - creado_en))::integer
         where token = $1 and activo = true`,
        [token]
      ).catch(() => {});
    }
    return res.status(401).json({ mensaje: 'Token invalido o expirado' });
  }
}

// Reemplaza a requireRol/bloquearCliente: en vez de comparar el codigo de
// rol contra una lista fija por ruta, consulta la matriz dinamica
// rol_menu_permisos (ver utils/permisos.js). Un super-admin siempre pasa,
// igual que antes.
function requirePermiso(menuCodigo, permisoCodigo) {
  return async (req, res, next) => {
    if (!req.usuario) return res.status(401).json({ mensaje: 'No autenticado' });
    if (req.usuario.es_super_admin) return next();
    try {
      const tiene = await tienePermiso(req.usuario.rol, menuCodigo, permisoCodigo);
      if (!tiene) return res.status(403).json({ mensaje: 'No tienes permisos para esta accion' });
      next();
    } catch (err) { next(err); }
  };
}

// Deja disponible req.empresaId a partir de la empresa activa del token, y
// req.clienteId cuando el rol activo es 'cliente' (null para el resto).
// Bloquea tokens parciales (login pendiente de seleccionar empresa) y a
// usuarios sin ninguna empresa activa asociada.
function requireEmpresa(req, res, next) {
  if (!req.usuario || !req.usuario.empresa_id) {
    return res.status(403).json({ mensaje: 'La sesion no tiene una empresa activa seleccionada' });
  }
  req.empresaId = req.usuario.empresa_id;
  req.clienteId = req.usuario.rol === 'cliente' ? req.usuario.cliente_id : null;
  next();
}

function requireSuperAdmin(req, res, next) {
  if (!req.usuario || !req.usuario.es_super_admin) {
    return res.status(403).json({ mensaje: 'Requiere permisos de super administrador' });
  }
  next();
}

// Pide la contrasena de la SESION ACTUAL (no la del registro que se borra)
// y la verifica contra la BD antes de dejar pasar un delete -- pedido
// explicito del usuario para que eliminar cualquier registro no sea un
// solo click accidental. Mismo patron ya usado a mano en carritos.eliminar
// y equiposAsignados.eliminar/eliminarHistorial, factorizado aqui para no
// duplicar el bcrypt.compare en cada controller.
async function requirePassword(req, res, next) {
  const { password } = req.body;
  if (!password) return res.status(400).json({ mensaje: 'La contrasena es requerida' });
  try {
    const { rows } = await pool.query('select password_hash from usuarios where id = $1', [req.usuario.id]);
    // 403, no 401: el interceptor del frontend trata cualquier 401 como
    // "sesion invalida" y cierra la sesion -- esto es solo una contrasena
    // equivocada, no un token vencido.
    const passwordOk = rows[0] && await bcrypt.compare(password, rows[0].password_hash);
    if (!passwordOk) return res.status(403).json({ mensaje: 'Contrasena incorrecta' });
    next();
  } catch (err) { next(err); }
}

module.exports = { requireAuth, requirePermiso, requireEmpresa, requireSuperAdmin, requirePassword };
