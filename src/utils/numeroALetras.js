// Utilidad para convertir montos numéricos a letras (Formato SUNAT Perú - Soles)

const UNIDADES = [
  '', 'UN', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE',
  'DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE',
  'VEINTE', 'VEINTIÚN', 'VEINTIDÓS', 'VEINTITRÉS', 'VEINTICUATRO', 'VEINTICINCO', 'VEINTISÉIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'
];

const DECENAS = [
  '', '', 'VEINTE', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'
];

const CENTENAS = [
  '', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS',
  'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'
];

function convertirGrupo(n) {
  if (n === 0) return '';
  if (n === 100) return 'CIEN';

  let texto = '';
  const centena = Math.floor(n / 100);
  const resto = n % 100;

  if (centena > 0) {
    texto += CENTENAS[centena];
    if (resto > 0) texto += ' ';
  }

  if (resto > 0) {
    if (resto < 30) {
      texto += UNIDADES[resto];
    } else {
      const decena = Math.floor(resto / 10);
      const unidad = resto % 10;
      texto += DECENAS[decena];
      if (unidad > 0) {
        texto += ' Y ' + UNIDADES[unidad];
      }
    }
  }

  return texto.trim();
}

function convertirEntero(numero) {
  if (numero === 0) return 'CERO';

  let partes = [];

  const millones = Math.floor(numero / 1000000);
  const restoMillones = numero % 1000000;

  if (millones > 0) {
    if (millones === 1) {
      partes.push('UN MILLÓN');
    } else {
      partes.push(`${convertirEntero(millones)} MILLONES`);
    }
  }

  const miles = Math.floor(restoMillones / 1000);
  const cientos = restoMillones % 1000;

  if (miles > 0) {
    if (miles === 1) {
      partes.push('MIL');
    } else {
      partes.push(`${convertirGrupo(miles)} MIL`);
    }
  }

  if (cientos > 0) {
    partes.push(convertirGrupo(cientos));
  }

  return partes.join(' ').trim();
}

export function numeroALetras(monto, moneda = 'SOLES') {
  const valor = Math.abs(Number(monto) || 0);
  const entero = Math.floor(valor);
  const centavos = Math.round((valor - entero) * 100);

  // Ajuste si el redondeo de centavos llega a 100
  const enteroFinal = centavos === 100 ? entero + 1 : entero;
  const centavosFinal = centavos === 100 ? 0 : centavos;

  const letrasEntero = convertirEntero(enteroFinal);
  const centavosStr = String(centavosFinal).padStart(2, '0');

  return `SON: ${letrasEntero} CON ${centavosStr}/100 ${moneda}`;
}
