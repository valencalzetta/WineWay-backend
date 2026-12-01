import { z } from 'zod';
import { ErrorHTTP } from './http.js';

export function variantesCodigo(codigo: string) {
  // iOS puede informar un UPC-A de 12 dígitos como un EAN-13 con cero inicial.
  if (/^0\d{12}$/.test(codigo)) return [codigo, codigo.slice(1)];
  if (/^\d{12}$/.test(codigo)) return [codigo, `0${codigo}`];
  return [codigo];
}

function esGtin(codigo: string) {
  if (!/^(?:\d{8}|\d{12,14})$/.test(codigo) || /^0+$/.test(codigo)) return false;
  const suma = Array.from(codigo)
    .reverse()
    .reduce((total, digito, i) => total + Number(digito) * (i % 2 === 0 ? 1 : 3), 0);
  return suma % 10 === 0;
}

const respuestaProducto = z.object({
  status: z.literal('success'),
  product: z.object({
    code: z.string(),
    product_name: z.string().nullish(),
    product_name_es: z.string().nullish(),
    brands: z.string().nullish(),
    categories_tags: z.array(z.string()).nullish(),
  }),
});
const respuestaSepa = z.object({
  ean: z.string(),
  producto: z.object({ nombre: z.string().trim(), marca: z.string().nullish() }),
});

const tiposVino: ReadonlyMap<string, string> = new Map([
  ['en:sparkling-wines', 'Espumante'],
  ['en:red-wines', 'Tinto'],
  ['en:white-wines', 'Blanco'],
  ['en:rose-wines', 'Rosado'],
]);

async function solicitarProducto<T>(url: URL, schema: z.ZodType<T>) {
  const respuesta = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'WineWay/1.0 (https://github.com/valencalzetta/WineWay-backend)',
    },
    signal: AbortSignal.timeout(3000),
  });
  if (respuesta.status === 404) return null;
  if (!respuesta.ok) throw new Error(`El proveedor respondió ${respuesta.status}.`);
  return schema.parse(await respuesta.json());
}

async function consultarOpenFoodFacts(codigo: string) {
  const url = new URL(`https://world.openfoodfacts.org/api/v3/product/${codigo}`);
  url.searchParams.set('fields', 'code,product_name,product_name_es,brands,categories_tags');
  const producto = (await solicitarProducto(url, respuestaProducto))?.product;
  if (!producto || !variantesCodigo(codigo).includes(producto.code)) return null;
  const categorias = producto.categories_tags ?? [];
  const tipo = [...tiposVino].find(([categoria]) => categorias.includes(categoria))?.[1];
  if (!tipo && !categorias.includes('en:wines')) return null;
  const nombre = producto.product_name_es?.trim() || producto.product_name?.trim();
  const bodegaNombre = producto.brands?.trim();
  if (!nombre && !bodegaNombre && !tipo) return null;
  return {
    codigoBarras: codigo,
    nombre: nombre?.slice(0, 200),
    bodegaNombre: bodegaNombre?.slice(0, 200) || undefined,
    tipo,
  };
}

async function consultarSepa(codigo: string) {
  const url = new URL(
    `https://hysmarcos.github.io/superprecios-claros/v1/sku/${codigo}/NACIONAL.json`,
  );
  const ficha = await solicitarProducto(url, respuestaSepa);
  if (!ficha || !variantesCodigo(codigo).includes(ficha.ean)) return null;
  const { nombre, marca } = ficha.producto;
  if (!/^(?:vino|espumante|espumoso|champa[ñn][ae])\b/i.test(nombre)) return null;
  const tipo = /^(?:vino )?espum(?:ante|oso)\b|^champa[ñn][ae]\b/i.test(nombre)
    ? 'Espumante'
    : nombre.match(/^vino (tinto|blanco|rosado)\b/i)?.[1];
  return {
    codigoBarras: codigo,
    nombre: nombre.slice(0, 200),
    bodegaNombre: marca?.trim().slice(0, 200) || undefined,
    tipo: tipo && tipo[0].toUpperCase() + tipo.slice(1).toLowerCase(),
  };
}

export async function buscarVinoExterno(codigo: string) {
  if (!esGtin(codigo)) return null;
  let proveedorIndisponible = false;
  const registrarFallo = () => {
    proveedorIndisponible = true;
    return null;
  };
  const principal = await consultarOpenFoodFacts(codigo).catch(registrarFallo);
  if (principal) return { origen: 'OPEN_FOOD_FACTS', vino: principal };
  const respaldo = await consultarSepa(codigo).catch(registrarFallo);
  if (respaldo) return { origen: 'SEPA', vino: respaldo };
  if (proveedorIndisponible)
    throw new ErrorHTTP(
      503,
      'BUSQUEDA_EXTERNA_NO_DISPONIBLE',
      'La búsqueda externa no está disponible. Podés cargar el vino manualmente.',
    );
  return null;
}
