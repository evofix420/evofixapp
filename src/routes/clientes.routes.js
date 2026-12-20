import { Router } from 'express';
import {
  listarClientes,
  verificarDocumento,
  obtenerClientePorId,
  obtenerHistorialCliente,
  crearCliente,
  actualizarCliente,
  cambiarEstadoCliente,
  eliminarCliente
} from '../controllers/clientes.controller.js';
import { verificarToken, permitirRoles } from '../middlewares/auth.middleware.js';

const router = Router();

router.use(verificarToken);

// Rutas fijas antes de /:id
router.get('/', listarClientes);
router.get('/verificar-documento', verificarDocumento);

// Detalle e historial
router.get('/:id/historial', obtenerHistorialCliente);
router.get('/:id', obtenerClientePorId);

// CRUD y estado
router.post('/', crearCliente);
router.put('/:id', actualizarCliente);
router.patch('/:id/estado', permitirRoles('admin', 'super_admin'), cambiarEstadoCliente);
router.delete('/:id', permitirRoles('admin', 'super_admin'), eliminarCliente);

export default router;