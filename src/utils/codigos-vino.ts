import { z } from 'zod';
import { ErrorHTTP } from './http.js';

export function variantesCodigo(codigo: string) {
  // iOS puede informar un UPC-A de 12 dígitos como un EAN-13 con cero inicial.
  if (/^0\d{12}$/.test(codigo)) return [codigo, codigo.slice(1)];
  if (/^\d{12}$/.test(codigo)) return [codigo, `0${codigo}`];
  return [codigo];
}

// EAN-8, UPC-A, EAN-13 o GTIN-14 con su dígito verificador correcto.
export function esGtin(codigo: string) {
  if (!/^(?:\d{8}|\d{12,14})$/.test(codigo) || /^0+$/.test(codigo)) return false;
  const suma = Array.from(codigo)
    .reverse()
    .reduce((total, digito, i) => total + Number(digito) * (i % 2 === 0 ? 1 : 3), 0);
  return suma % 10 === 0;
}

const respuestaSepa = z.object({
  ean: z.string(),
  producto: z.object({ nombre: z.string().trim(), marca: z.string().nullish() }),
});

const respuestaJumbo = z.object({
  productName: z.string().trim(),
  brand: z.string().nullish(),
  categories: z.array(z.string()).default([]),
  items: z.array(z.object({ ean: z.string().nullish() })),
  Variedad: z.array(z.string()).optional(),
  Cepa: z.array(z.string()).optional(),
});
const respuestaVinoteca = z.object({
  sku: z.string(),
  name: z.string().trim(),
  brands: z.array(z.object({ name: z.string() })).default([]),
  categories: z.array(z.object({ slug: z.string() })).default([]),
  attributes: z.array(z.object({
    taxonomy: z.string().optional(),
    terms: z.array(z.object({ name: z.string() })).default([]),
  })).default([]),
});

async function solicitarProducto<T>(url: URL, schema: z.ZodType<T>, signal: AbortSignal) {
  const respuesta = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'WineWay/1.0 (https://github.com/valencalzetta/WineWay-backend)',
    },
    signal,
  });
  if (respuesta.status === 404) return null;
  if (!respuesta.ok) throw new Error(`El proveedor respondió ${respuesta.status}.`);
  return schema.parse(await respuesta.json());
}

async function consultarSepa(codigo: string, signal: AbortSignal) {
  const url = new URL(
    `https://hysmarcos.github.io/superprecios-claros/v1/sku/${codigo}/NACIONAL.json`,
  );
  const ficha = await solicitarProducto(url, respuestaSepa, signal);
  if (!ficha || !variantesCodigo(codigo).includes(ficha.ean)) return null;
  const { nombre, marca } = ficha.producto;
  if (!nombre) return null;
  if (!/^(?:vino|espumante|espumoso|champa[ñn][ae])\b/i.test(nombre)) return false;
  const tipo = tipoPorNombre(nombre);
  return {
    codigoBarras: codigo,
    nombre: nombre.slice(0, 200),
    bodegaNombre: marca?.trim().slice(0, 200) || undefined,
    tipo,
  };
}

function tipoPorNombre(nombre: string) {
  if (/^(?:vino )?espum(?:ante|oso)\b|^champa[ñn][ae]\b/i.test(nombre)) return 'Espumante';
  const tipo = nombre.match(/^vino (tinto|blanco|rosado)\b/i)?.[1];
  return tipo && tipo[0].toUpperCase() + tipo.slice(1).toLowerCase();
}

async function consultarJumbo(codigo: string, signal: AbortSignal) {
  const url = new URL('https://www.jumbo.com.ar/api/catalog_system/pub/products/search');
  url.searchParams.set('fq', `alternateIds_Ean:${codigo}`);
  const filas = await solicitarProducto(url, z.array(z.unknown()), signal);
  const variantes = variantesCodigo(codigo);
  for (const fila of filas ?? []) {
    const producto = respuestaJumbo.safeParse(fila).data;
    if (!producto?.items.some((item) => item.ean && variantes.includes(item.ean))) continue;
    const nombre = producto.productName;
    if (!nombre) continue;
    const categorias = producto.categories.flatMap((categoria) => categoria.toLowerCase().split('/'));
    if (!/^(?:vino|espumante|espumoso|champa[ñn][ae])\b/i.test(nombre)
      && !categorias.some((categoria) => /^vinos?(?: |$)/.test(categoria))) return false;
    // Algunas categorías mezclan vinos y espumantes. Para vincular solo usamos el tipo explícito.
    return {
      codigoBarras: codigo,
      nombre: nombre.slice(0, 200),
      bodegaNombre: producto.brand?.trim().slice(0, 200) || undefined,
      cepasTexto: (producto.Variedad ?? producto.Cepa)?.join(', ').trim().slice(0, 200) || undefined,
      tipo: tipoPorNombre(nombre),
    };
  }
  return null;
}

async function consultarBorrachines(codigo: string, signal: AbortSignal) {
  const url = new URL('https://borrachines.com.ar/wp-json/wc/store/v1/products');
  url.searchParams.set('sku', codigo);
  const filas = await solicitarProducto(url, z.array(z.unknown()), signal);
  const variantes = variantesCodigo(codigo);
  for (const fila of filas ?? []) {
    const producto = respuestaVinoteca.safeParse(fila).data;
    if (!producto || !producto.name || !variantes.includes(producto.sku)) continue;
    const categorias = producto.categories.map(({ slug }) => slug);
    if (!categorias.some((categoria) => /^(?:vinos|vino-)/.test(categoria))) continue;
    const cepas = producto.attributes.find(({ taxonomy }) => taxonomy === 'pa_cepa')?.terms;
    return {
      codigoBarras: codigo,
      nombre: producto.name.slice(0, 200),
      bodegaNombre: producto.brands[0]?.name.trim().slice(0, 200) || undefined,
      cepasTexto: cepas?.map(({ name }) => name).join(', ').trim().slice(0, 200) || undefined,
      tipo: tipoPorNombre(producto.name) ?? tipoPorNombre(categorias.find((c) => /^vino-/.test(c))?.replaceAll('-', ' ') ?? ''),
    };
  }
  return null;
}

const proveedores = [
  { origen: 'SEPA', consultar: consultarSepa },
  { origen: 'JUMBO', consultar: consultarJumbo },
  { origen: 'BORRACHINES', consultar: consultarBorrachines },
] as const;

export async function buscarVinoExterno(codigo: string) {
  if (!esGtin(codigo)) return null;
  // Las fuentes se consultan a la vez, con 1,8 s como máximo. La que encuentra el vino
  // cancela los pedidos de las demás, así que no se espera de más.
  // Cada resultado es: el vino, false (no es vino), null (no lo tiene) o undefined (caída).
  const cancelar = new AbortController();
  const signal = AbortSignal.any([cancelar.signal, AbortSignal.timeout(1800)]);
  const resultados = await Promise.all(
    proveedores.map(({ consultar }) =>
      consultar(codigo, signal).then(
        (vino) => {
          if (vino) cancelar.abort();
          return vino;
        },
        () => undefined,
      ),
    ),
  );
  for (const [i, vino] of resultados.entries()) if (vino) return { origen: proveedores[i].origen, vino };
  if (resultados.includes(false)) throw productoNoEsVino();
  // Las fuentes son respaldo unas de otras: el error sale solo si se cayeron todas.
  if (resultados.every((r) => r === undefined))
    throw new ErrorHTTP(
      503,
      'BUSQUEDA_EXTERNA_NO_DISPONIBLE',
      'La búsqueda externa no está disponible. Podés cargar el vino manualmente.',
    );
  return null;
}

function productoNoEsVino() {
  return new ErrorHTTP(422, 'PRODUCTO_NO_ES_VINO', 'Este código corresponde a un producto que no es un vino.');
}
