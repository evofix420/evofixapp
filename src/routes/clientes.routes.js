import { Router } from 'express';
import {
  listarClientes,
  crearCliente,
  actualizarCliente,
  eliminarCliente
} from '../controllers/clientes.controller.js';
import { verificarToken } from '../middlewares/auth.middleware.js';

const router = Router();

router.use(verificarToken);
router.get('/', listarClientes);
router.post('/', crearCliente);
router.put('/:id', actualizarCliente);
router.delete('/:id', eliminarCliente);

export default router;