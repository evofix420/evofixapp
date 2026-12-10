import { Router } from 'express';
import {
  obtenerCatalogosProducto,
  crearCategoriaRapida,
  crearMarcaRapida,
  crearProducto,
  listarProductos,
  buscarPorCodigoBarras,
  actualizarProducto,
  eliminarProducto
} from '../controllers/productos.controller.js';
import { verificarToken } from '../middlewares/auth.middleware.js';

const router = Router();

router.use(verificarToken);

// Catálogos para los selectores (Categorías y Marcas)
router.get('/catalogos', obtenerCatalogosProducto);
router.post('/categorias', crearCategoriaRapida);
router.post('/marcas', crearMarcaRapida);

// CRUD y búsqueda de productos
router.post('/', crearProducto);
router.get('/', listarProductos);
router.get('/barras/:codigo', buscarPorCodigoBarras);
router.put('/:id', actualizarProducto);
router.delete('/:id', eliminarProducto);

export default router;