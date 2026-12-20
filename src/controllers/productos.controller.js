import { supabase } from '../config/supabase.js';

// Genera código de barras EAN-13 interno si el repuesto no trae uno de fábrica
const generarCodigoBarrasInterno = () => {
  return '775' + Math.floor(1000000000 + Math.random() * 9000000000).toString();
};

// Helper: consulta una tabla catálogo soportando tanto diseño multi-taller como global
async function listarCatalogo(tabla, tallerId) {
  let { data, error } = await supabase
    .from(tabla)
    .select('id, nombre')
    .or(`taller_id.eq.${tallerId},taller_id.is.null`)
    .order('nombre', { ascending: true });

  // Si la tabla no tiene columna taller_id (42703), consulta todos los registros
  if (error?.code === '42703') {
    const resGlobal = await supabase
      .from(tabla)
      .select('id, nombre')
      .order('nombre', { ascending: true });
    data = resGlobal.data;
    error = resGlobal.error;
  }

  if (error) throw error;
  return data || [];
}

// Helper: inserta en tabla catálogo soportando multi-taller o global
async function insertarCatalogo(tabla, tallerId, nombre) {
  const nombreLimpio = nombre.trim();
  let { data, error } = await supabase
    .from(tabla)
    .insert([{ taller_id: tallerId, nombre: nombreLimpio }])
    .select('id, nombre')
    .single();

  if (error?.code === '42703') {
    const resGlobal = await supabase
      .from(tabla)
      .insert([{ nombre: nombreLimpio }])
      .select('id, nombre')
      .single();
    data = resGlobal.data;
    error = resGlobal.error;
  }

  if (error) throw error;
  return data;
}

// 0. Obtener categorías y marcas para los selectores del modal
export const obtenerCatalogosProducto = async (req, res) => {
  try {
    const tallerId = req.user.taller_id;
    const [categorias, marcas] = await Promise.all([
      listarCatalogo('categorias', tallerId),
      listarCatalogo('marcas', tallerId)
    ]);

    res.json({ ok: true, categorias, marcas });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: error.message });
  }
};

// 0.1 Crear categoría rápida desde el modal (+)
export const crearCategoriaRapida = async (req, res) => {
  try {
    const tallerId = req.user.taller_id;
    const { nombre } = req.body;
    if (!nombre?.trim()) {
      return res.status(400).json({ ok: false, mensaje: 'El nombre de la categoría es obligatorio' });
    }

    const categoria = await insertarCatalogo('categorias', tallerId, nombre);
    res.status(201).json({ ok: true, categoria });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};

// 0.2 Crear marca rápida desde el modal (+)
export const crearMarcaRapida = async (req, res) => {
  try {
    const tallerId = req.user.taller_id;
    const { nombre } = req.body;
    if (!nombre?.trim()) {
      return res.status(400).json({ ok: false, mensaje: 'El nombre de la marca es obligatorio' });
    }

    const marca = await insertarCatalogo('marcas', tallerId, nombre);
    res.status(201).json({ ok: true, marca });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};

// 1. Crear producto o repuesto
export const crearProducto = async (req, res) => {
  try {
    const tallerId = req.user.taller_id;
    const {
      categoria_id = null,
      marca_id = null,
      codigo_barras,
      sku = null,
      nombre,
      descripcion = null,
      precio_compra = 0,
      precio_venta,
      stock = 0,
      stock_minimo = 2
    } = req.body;

    if (!nombre?.trim()) {
      return res.status(400).json({ ok: false, mensaje: 'El nombre del producto es obligatorio' });
    }

    const codigoFinal = codigo_barras?.trim() || generarCodigoBarrasInterno();

    const { data, error } = await supabase
      .from('productos')
      .insert([{
        taller_id: tallerId,
        categoria_id: categoria_id ? Number(categoria_id) : null,
        marca_id: marca_id ? Number(marca_id) : null,
        codigo_barras: codigoFinal,
        sku: sku?.trim() ? sku.trim().toUpperCase() : null,
        nombre: nombre.trim(),
        descripcion: descripcion?.trim() || null,
        precio_compra: Number(precio_compra || 0),
        precio_venta: Number(precio_venta || 0),
        stock: Number(stock || 0),
        stock_minimo: Number(stock_minimo || 2)
      }])
      .select(`
        *,
        categorias ( id, nombre ),
        marcas ( id, nombre )
      `)
      .single();

    if (error) throw error;

    res.status(201).json({ ok: true, mensaje: 'Producto registrado', producto: data });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};

// 2. Listar productos o buscar por nombre / código de barras / SKU
export const listarProductos = async (req, res) => {
  try {
    const tallerId = req.user.taller_id;
    const { buscar } = req.query;

    let query = supabase
      .from('productos')
      .select(`
        *,
        categorias ( id, nombre ),
        marcas ( id, nombre )
      `)
      .eq('taller_id', tallerId)
      .eq('activo', true)
      .order('nombre', { ascending: true });

    if (buscar) {
      query = query.or(`codigo_barras.eq.${buscar},sku.ilike.%${buscar}%,nombre.ilike.%${buscar}%`);
    }

    const { data, error } = await query;
    if (error) throw error;

    res.json({ ok: true, productos: data });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: error.message });
  }
};

// 3. Escaneo directo por código de barras (para lector láser o cámara en POS)
export const buscarPorCodigoBarras = async (req, res) => {
  try {
    const tallerId = req.user.taller_id;
    const { codigo } = req.params;

    const { data: producto, error } = await supabase
      .from('productos')
      .select('id, codigo_barras, sku, nombre, precio_venta, stock')
      .eq('taller_id', tallerId)
      .eq('codigo_barras', codigo.trim())
      .eq('activo', true)
      .single();

    if (error || !producto) {
      return res.status(404).json({ ok: false, mensaje: 'Producto no encontrado con ese código de barras' });
    }

    res.json({ ok: true, producto });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: error.message });
  }
};

// 4. Actualizar producto (stock, precios, categoría, marca, SKU, descripción)
export const actualizarProducto = async (req, res) => {
  try {
    const tallerId = req.user.taller_id;
    const { id } = req.params;
    const {
      categoria_id = null,
      marca_id = null,
      codigo_barras,
      sku = null,
      nombre,
      descripcion = null,
      precio_compra = 0,
      precio_venta,
      stock = 0,
      stock_minimo = 2
    } = req.body;

    const { data, error } = await supabase
      .from('productos')
      .update({
        categoria_id: categoria_id ? Number(categoria_id) : null,
        marca_id: marca_id ? Number(marca_id) : null,
        codigo_barras: codigo_barras?.trim(),
        sku: sku?.trim() ? sku.trim().toUpperCase() : null,
        nombre: nombre?.trim(),
        descripcion: descripcion?.trim() || null,
        precio_compra: Number(precio_compra || 0),
        precio_venta: Number(precio_venta || 0),
        stock: Number(stock || 0),
        stock_minimo: Number(stock_minimo || 2)
      })
      .eq('id', id)
      .eq('taller_id', tallerId)
      .select(`
        *,
        categorias ( id, nombre ),
        marcas ( id, nombre )
      `)
      .single();

    if (error) throw error;

    res.json({ ok: true, mensaje: 'Producto actualizado', producto: data });
  } catch (error) { 
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};

// 5. Eliminar producto (borrado lógico para no afectar historial de ventas)
export const eliminarProducto = async (req, res) => {
  try {
    const tallerId = req.user.taller_id;
    const { id } = req.params;

    const { error } = await supabase
      .from('productos')
      .update({ activo: false })
      .eq('id', id)
      .eq('taller_id', tallerId);

    if (error) throw error;

    res.json({ ok: true, mensaje: 'Producto eliminado del inventario' });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};