import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { DB } from '../prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { encontrado, ErrorHTTP, id } from '../utils/http.js';
import { buscarVinoExterno, esGtin, variantesCodigo } from '../utils/codigos-vino.js';
import { exigirSesion } from './auth.js';
export const incluirBodega = {
  experiencias: { include: { tipo: true, horarios: true } },
  vinos: { include: { cepas: { include: { cepa: true } } } },
  resenas: { select: { valoracion: true } },
} satisfies Prisma.BodegaInclude;
type BodegaCompleta = Prisma.BodegaGetPayload<{ include: typeof incluirBodega }>;
export function presentarBodega(b: BodegaCompleta) {
  const experiencias = b.experiencias.filter((e) => e.activa);
  const promedio = experiencias.length
    ? Math.round(experiencias.reduce((s, e) => s + e.precioCentavos, 0) / experiencias.length)
    : null;
  const fotos = b.fotos as string[];
  const { resenas, ...datos } = b;
  return {
    ...datos,
    experiencias,
    coordenadas: { latitude: b.latitud, longitude: b.longitud },
    imagen: fotos[0] ? { uri: fotos[0] } : undefined,
    precioPromedioCentavos: promedio,
    precio: promedio === null ? null : promedio / 100,
    rating: b.ratingDemostracion,
    ratingFuente: b.ratingDemostracion === null ? null : 'DEMOSTRACION',
    ratingWineWay: resenas.length
      ? resenas.reduce((s, v) => s + v.valoracion, 0) / resenas.length
      : null,
    cantidadResenas: resenas.length,
    experienciaDestacada: experiencias[0]?.nombre ?? 'Sin experiencias activas',
  };
}
export const incluirVino = {
  bodega: true,
  cepas: { include: { cepa: true } },
} satisfies Prisma.VinoInclude;
export function rutasCatalogo(db: DB) {
  const r = Router();
  const vinoPorCodigo = (variantes: string[]) =>
    db.vino.findFirst({ where: { codigoBarras: { in: variantes } }, include: incluirVino });
  // Opciones de los filtros: no hay tablas de zonas ni de tipos, así que se obtienen de los
  // valores distintos que ya existen. La base los devuelve sin repetidos (GROUP BY / DISTINCT)
  // en vez de mandarle a Express una fila por bodega o por vino para deduplicar en JS.
  // (findMany con distinct no sirve: en SQLite Prisma trae todas las filas y deduplica en memoria).
  r.get('/catalogo/filtros', async (_req, res) => {
    const activas = { activa: true };
    const [zonas, tiposBodega, caracteristicas, tiposVino, perfilesVino, cepas, tiposExperiencia] =
      await Promise.all([
        db.bodega.groupBy({ by: ['zona'], where: activas, orderBy: { zona: 'asc' } }),
        db.bodega.groupBy({ by: ['tipo'], where: activas, orderBy: { tipo: 'asc' } }),
        // caracteristicas es un array Json: json_each lo abre en filas para el DISTINCT.
        db.$queryRaw<{ valor: string }[]>`
          SELECT DISTINCT json_each.value AS valor FROM Bodega, json_each(Bodega.caracteristicas)
          WHERE Bodega.activa = 1 ORDER BY valor`,
        db.vino.groupBy({ by: ['tipo'], orderBy: { tipo: 'asc' } }),
        db.vino.groupBy({ by: ['perfil'], where: { perfil: { not: null } }, orderBy: { perfil: 'asc' } }),
        db.cepa.findMany({ orderBy: { nombre: 'asc' } }),
        db.tipoExperiencia.findMany({ orderBy: { nombre: 'asc' } }),
      ]);
    res.json({
      zonas: zonas.map((z) => z.zona),
      tiposBodega: tiposBodega.map((t) => t.tipo),
      caracteristicas: caracteristicas.map((c) => c.valor),
      tiposVino: tiposVino.map((t) => t.tipo),
      perfilesVino: perfilesVino.map((p) => p.perfil),
      cepas,
      tiposExperiencia,
    });
  });
  r.get('/bodegas', async (req, res) => {
    //Zod toma req.query, valida su contenido y devuelve el resultado en q.
    const q = z
      .object({
        pagina: z.coerce.number().int().min(1).default(1),
        limite: z.coerce.number().int().min(1).max(100).default(50),
        zona: z.string().optional(),
        busqueda: z.string().optional(),
        tipo: z.string().optional(),
        tipoExperiencia: z.string().optional(),
        gastronomia: z.enum(['true', 'false']).optional(),
        tipoVino: z.string().optional(),
        cepa: z.string().optional(),
        perfil: z.string().optional(),
        caracteristica: z.string().optional(),
        recomendada: z.enum(['true', 'false']).optional(),
        precioMin: z.coerce.number().nonnegative().optional(),
        precioMax: z.coerce.number().nonnegative().optional(),
        ratingMin: z.coerce.number().min(0).max(5).optional(),
        lat: z.coerce.number().min(-90).max(90).optional(),
        lng: z.coerce.number().min(-180).max(180).optional(),
        distanciaMaxKm: z.coerce.number().nonnegative().optional(),
      })
      .strict()
      .refine(
        (v) => (v.lat === undefined) === (v.lng === undefined),
        'Se requieren lat y lng juntos.',
      )
      .refine(
        (v) => v.precioMin === undefined || v.precioMax === undefined || v.precioMin <= v.precioMax,
        'El precio mínimo no puede superar al máximo.',
      )
      .refine(
        (v) => v.distanciaMaxKm === undefined || v.lat !== undefined,
        'La distancia requiere un punto de referencia.',
      )
      .parse(req.query);

    // where: objeto con las condiciones que Prisma aplicará al consultar la base.
    // Todos los filtros van acá para que SQLite filtre ANTES de paginar: si filtráramos
    // después en JS, cada página traería filas de más y el total no sería real.
    const where: Prisma.BodegaWhereInput = { activa: true, zona: q.zona, tipo: q.tipo };
    const condiciones: Prisma.BodegaWhereInput[] = [];
    if (q.recomendada) where.recomendada = q.recomendada === 'true';
    if (q.ratingMin !== undefined) where.ratingDemostracion = { gte: q.ratingMin };
    // caracteristicas es un array Json y Prisma no puede buscar dentro de un array en SQLite.
    // json_each() de SQLite abre el array en filas y se compara cada valor exacto.
    if (q.caracteristica) {
      const conCaracteristica = await db.$queryRaw<{ id: string }[]>`
        SELECT DISTINCT Bodega.id FROM Bodega, json_each(Bodega.caracteristicas)
        WHERE json_each.value = ${q.caracteristica}`;
      condiciones.push({ id: { in: conCaracteristica.map((b) => b.id) } });
    }
    if (q.busqueda)
      where.OR = [
        { nombre: { contains: q.busqueda } },
        { localidad: { contains: q.busqueda } },
        { zona: { contains: q.busqueda } },
      ];
    if (q.tipoExperiencia || q.gastronomia)
      where.experiencias = {
        some: {
          activa: true,
          ...(q.tipoExperiencia ? { tipoId: q.tipoExperiencia } : {}),
          ...(q.gastronomia ? { tipo: { gastronomia: q.gastronomia === 'true' } } : {}),
        },
      };
    if (q.tipoVino || q.cepa || q.perfil)
      where.vinos = {
        some: {
          tipo: q.tipoVino,
          perfil: q.perfil,
          ...(q.cepa ? { cepas: { some: { cepaId: q.cepa } } } : {}),
        },
      };
    // El precio de una bodega es el promedio de sus experiencias activas: no es una columna,
    // así que lo calcula la base con una agregación (GROUP BY + HAVING) y devuelve los ids.
    if (q.precioMin !== undefined || q.precioMax !== undefined) {
      const grupos = await db.experiencia.groupBy({
        by: ['bodegaId'],
        where: { activa: true },
        having: { precioCentavos: { _avg: { gte: q.precioMin, lte: q.precioMax } } },
      });
      condiciones.push({ id: { in: grupos.map((g) => g.bodegaId) } });
    }
    // Distancia con Pitágoras: Prisma no permite operar columnas en el where, así que va una
    // consulta SQL parametrizada (los ${} viajan como parámetros, no se pegan al texto).
    if (q.distanciaMaxKm !== undefined) {
      const { kmLat, kmLng } = kmPorGrado(q.lat!);
      const cercanas = await db.$queryRaw<{ id: string }[]>`
        SELECT id FROM Bodega
        WHERE ((latitud - ${q.lat}) * ${kmLat}) * ((latitud - ${q.lat}) * ${kmLat})
            + ((longitud - ${q.lng}) * ${kmLng}) * ((longitud - ${q.lng}) * ${kmLng})
            <= ${q.distanciaMaxKm * q.distanciaMaxKm}`;
      condiciones.push({ id: { in: cercanas.map((b) => b.id) } });
    }
    if (condiciones.length) where.AND = condiciones;

    // Paginación real: la base devuelve sólo la página pedida (skip/take = OFFSET/LIMIT) y
    // cuenta el total con el mismo where. El id desempata nombres iguales para que el orden
    // sea estable y ninguna bodega se repita ni se saltee entre páginas.
    const [pagina, total] = await Promise.all([
      db.bodega.findMany({
        where,
        include: incluirBodega,
        orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
        skip: (q.pagina - 1) * q.limite,
        take: q.limite,
      }),
      db.bodega.count({ where }),
    ]);
    res.json({
      items: pagina.map((b) => ({
        ...presentarBodega(b),
        distanciaKm: q.lat === undefined ? null : distancia(q.lat, q.lng!, b.latitud, b.longitud),
      })),
      total,
      pagina: q.pagina,
      limite: q.limite,
    });
  });
  r.get('/bodegas/:id', async (req, res) =>
    res.json(
      presentarBodega(
        encontrado(
          await db.bodega.findUnique({
            where: { id: id.parse(req.params.id) },
            include: incluirBodega,
          }),
        ),
      ),
    ),
  );
  const escanear: RequestHandler = async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const codigo = id.parse(req.params.codigo);
    const variantes = variantesCodigo(codigo);
    const vino = await vinoPorCodigo(variantes);
    if (vino) {
      res.json({ origen: 'CATALOGO', vino });
      return;
    }
    if (req.usuarioId) {
      const privado = await db.vinoFueraDeCatalogo.findFirst({
        where: { usuarioId: req.usuarioId, codigoBarras: { in: variantes } },
        orderBy: { id: 'asc' },
      });
      if (privado) {
        res.json({ origen: 'CAVA', vino: privado });
        return;
      }
    }
    if (!esGtin(codigo))
      throw new ErrorHTTP(400, 'CODIGO_NO_ADMITIDO', 'Usá el código de barras del producto.');
    // Las fuentes externas son solo un respaldo: sus datos completan el formulario de la cava
    // y nunca se escriben en el catálogo compartido.
    res.json(encontrado(await buscarVinoExterno(codigo)));
  };
  r.get('/vinos/escaneo/:codigo', exigirSesion(db, { opcional: true }), escanear);
  r.get('/vinos/:id', async (req, res) =>
    res.json(
      encontrado(
        await db.vino.findUnique({ where: { id: id.parse(req.params.id) }, include: incluirVino }),
      ),
    ),
  );
  r.get('/cepas', async (_req, res) =>
    res.json(await db.cepa.findMany({ orderBy: { nombre: 'asc' } })),
  );
  r.get('/tipos-experiencia', async (_req, res) =>
    res.json(await db.tipoExperiencia.findMany({ orderBy: { nombre: 'asc' } })),
  );
  return r;
}
// Cuántos km mide un grado cerca de la latitud de referencia. Un grado de latitud mide
// siempre ~111 km; uno de longitud se achica hacia los polos (por eso el coseno). En
// distancias cortas como las de Mendoza la Tierra se puede tratar como un plano.
function kmPorGrado(lat: number) {
  const kmLat = 111.32;
  return { kmLat, kmLng: kmLat * Math.cos((lat * Math.PI) / 180) };
}
// Pitágoras sobre los catetos pasados a km. La misma fórmula que usa el filtro SQL.
function distancia(lat: number, lng: number, a: number, b: number) {
  const { kmLat, kmLng } = kmPorGrado(lat);
  return Math.hypot((a - lat) * kmLat, (b - lng) * kmLng);
}
